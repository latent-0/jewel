"""Claude-powered collectors: AEO prompt answers (with web search) and post image tagging (vision)."""
import base64
import json

import anthropic
import httpx

from . import config

FALLBACK_BETA = "server-side-fallback-2026-07-01"

_client = None


def client() -> anthropic.Anthropic:
    global _client
    if _client is None:
        _client = anthropic.Anthropic()
    return _client


def usage_cost(resp) -> float:
    u = resp.usage
    cost = (u.input_tokens * config.PRICE_IN + u.output_tokens * config.PRICE_OUT) / 1_000_000
    stu = getattr(u, "server_tool_use", None)
    searches = getattr(stu, "web_search_requests", 0) or 0 if stu else 0
    return cost + searches * 0.01  # web search is billed per search


def ask_with_search(prompt: str, city: str, state: str) -> tuple[str, list[str], float]:
    """Ask the prompt the way a shopper would; return (answer text, cited URLs, cost USD)."""
    messages = [{"role": "user", "content": prompt}]
    tools = [{
        "type": "web_search_20260209", "name": "web_search", "max_uses": 3,
        "user_location": {"type": "approximate", "city": city or "Bengaluru", "region": state or "Karnataka", "country": "IN"},
    }]
    cost, text_parts, cited = 0.0, [], []
    for _ in range(4):  # resume pause_turn a few times at most
        resp = client().beta.messages.create(
            model=config.CLAUDE_MODEL, max_tokens=4000, messages=messages, tools=tools,
            output_config={"effort": "low"}, betas=[FALLBACK_BETA], fallbacks="default",
        )
        cost += usage_cost(resp)
        if resp.stop_reason == "refusal":
            break
        for block in resp.content:
            if block.type == "text":
                text_parts.append(block.text)
                for c in getattr(block, "citations", None) or []:
                    url = getattr(c, "url", None)
                    if url:
                        cited.append(url)
            elif block.type == "web_search_tool_result" and isinstance(block.content, list):
                cited.extend(r.url for r in block.content if getattr(r, "url", None))
        if resp.stop_reason != "pause_turn":
            break
        messages = messages + [{"role": "assistant", "content": resp.content}]
    return "\n".join(text_parts), list(dict.fromkeys(cited)), cost


POST_SCHEMA = {
    "type": "object",
    "properties": {
        "shoot_type": {"type": "string", "enum": ["studio", "instore", "flatlay", "ugc", "festive", "other"]},
        "synthetic_likelihood": {"type": "number", "description": "0 to 1: how likely the image is AI-generated or heavily AI-altered"},
        "palette": {"type": "array", "items": {"type": "string", "description": "hex colour like #aabbcc"}},
        "has_product": {"type": "boolean"},
        "festive": {"type": "boolean"},
    },
    "required": ["shoot_type", "synthetic_likelihood", "palette", "has_product", "festive"],
    "additionalProperties": False,
}

POST_RUBRIC = """You label Instagram posts from Indian jewellery brands. Look at the image and classify it.
shoot_type:
- studio: professional shoot (controlled lighting, model or styled product, clean backdrop)
- instore: phone photo or video frame taken inside a store (counters, displays, staff)
- flatlay: product laid flat or on a stand, product-only
- ugc: customer photo or repost (bride wearing pieces, casual setting)
- festive: designed festive or offer creative (greetings, festival graphics, text-heavy offer)
- other: anything else
synthetic_likelihood: your probability that the image is AI-generated or heavily AI-altered. Be calibrated; most photos are real.
palette: the 3 dominant colours as hex.
festive: true if it references a festival, muhurat or seasonal offer."""


def tag_image(url: str) -> tuple[dict, float]:
    """Download the image (Instagram CDN URLs often block third-party fetches) and tag it."""
    r = httpx.get(url, timeout=20, follow_redirects=True)
    r.raise_for_status()
    media_type = r.headers.get("content-type", "image/jpeg").split(";")[0]
    if media_type not in ("image/jpeg", "image/png", "image/webp", "image/gif"):
        media_type = "image/jpeg"
    data = base64.standard_b64encode(r.content).decode()
    resp = client().beta.messages.create(
        model=config.CLAUDE_MODEL, max_tokens=1000, betas=[FALLBACK_BETA], fallbacks="default",
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": POST_SCHEMA}},
        messages=[{"role": "user", "content": [
            {"type": "image", "source": {"type": "base64", "media_type": media_type, "data": data}},
            {"type": "text", "text": POST_RUBRIC},
        ]}],
    )
    cost = usage_cost(resp)
    if resp.stop_reason == "refusal":
        raise RuntimeError("model declined to tag this image")
    text = next(b.text for b in resp.content if b.type == "text")
    return json.loads(text), cost
