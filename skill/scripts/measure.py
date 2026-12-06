import collections
import datetime
import glob
import json
import os
import sys

COUNTED_LINE_TYPES = ("user", "assistant")
LONG_WAIT_SECONDS = 300
PROJECTS = os.path.expanduser("~/.claude/projects")


def entries(path):
    with open(path, errors="replace") as handle:
        for line in handle:
            try:
                yield json.loads(line)
            except ValueError:
                continue


def moment_of(entry):
    return datetime.datetime.fromisoformat(entry["timestamp"].replace("Z", "+00:00"))


def tool_uses(message):
    content = message.get("content")
    if not isinstance(content, list):
        return 0
    return sum(1 for block in content if isinstance(block, dict) and block.get("type") == "tool_use")


def measure(path):
    moments, seen_ids = [], set()
    tools, fresh, cache_read = 0, 0, 0
    for entry in entries(path):
        if entry.get("type") not in COUNTED_LINE_TYPES or "timestamp" not in entry:
            continue
        moments.append(moment_of(entry))
        message = entry.get("message")
        if not isinstance(message, dict):
            continue
        tools += tool_uses(message)
        usage = message.get("usage")
        if isinstance(usage, dict) and message.get("id") not in seen_ids:
            seen_ids.add(message.get("id"))
            fresh += sum(usage.get(field, 0) for field in ("input_tokens", "cache_creation_input_tokens", "output_tokens"))
            cache_read += usage.get("cache_read_input_tokens", 0)
    gaps = [(later - earlier).total_seconds() for earlier, later in zip(moments, moments[1:])]
    long_waits = [gap for gap in gaps if gap >= LONG_WAIT_SECONDS]
    wall = (moments[-1] - moments[0]).total_seconds() if moments else 0
    return wall / 60, sum(long_waits) / 60, len(long_waits), tools, fresh, cache_read


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: measure.py <session id, or the start of one>")
    mains = glob.glob(f"{PROJECTS}/*/{sys.argv[1]}*.jsonl")
    if not mains:
        sys.exit(f"no session log starts with {sys.argv[1]}")
    totals = collections.Counter()
    print("stream wall_min long_wait_min long_waits tools fresh_tokens cache_read_tokens")
    for main_log in mains:
        agents = sorted(glob.glob(f"{main_log[:-len('.jsonl')]}/subagents/*.jsonl"))
        for path in [main_log, *agents]:
            name = "main" if path == main_log else os.path.basename(path)[6:12]
            wall, waited, waits, tools, fresh, cache_read = measure(path)
            print(f"{name} {wall:.0f} {waited:.0f} {waits} {tools} {fresh} {cache_read}")
            totals.update(tools=tools, fresh=fresh, cache_read=cache_read)
    print(f"total tools {totals['tools']} fresh {totals['fresh']} cache_read {totals['cache_read']}")


if __name__ == "__main__":
    main()
