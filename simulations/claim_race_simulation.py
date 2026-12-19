"""Compare two ways to claim a request on the same virtual timeline."""

import argparse
import random
from collections import Counter
from typing import NamedTuple


class Event(NamedTuple):
    time_ms: int
    request_id: int
    attempt_id: int
    write: bool


def make_schedule(requests, seed, min_delay_ms, max_delay_ms):
    rng = random.Random(seed)
    events = []
    for request_id in range(requests):
        for attempt_id in range(rng.randint(2, 5)):
            delay_ms = rng.randint(min_delay_ms, max_delay_ms)
            events.append(Event(0, request_id, attempt_id, write=False))
            events.append(Event(delay_ms, request_id, attempt_id, write=True))
    # At the same time, actions for one request follow attempt order.
    return sorted(events)


def read_then_write(events):
    owners = {}
    pending = set()
    accepted = Counter()
    for event in events:
        attempt = (event.request_id, event.attempt_id)
        if not event.write:
            if event.request_id not in owners:
                pending.add(attempt)
        elif attempt in pending:
            pending.remove(attempt)
            owners[event.request_id] = event.attempt_id
            accepted[event.request_id] += 1
    return accepted


def append_then_check_first(events):
    journal = {}
    accepted = Counter()
    for event in events:
        if event.write:
            rows = journal.setdefault(event.request_id, [])
            rows.append(event.attempt_id)
            # The committed append and all earlier rows are visible to this read.
            if rows[0] == event.attempt_id:
                accepted[event.request_id] += 1
    return accepted


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--requests", type=int, default=200)
    parser.add_argument("--min-delay-ms", type=int, default=50)
    parser.add_argument("--max-delay-ms", type=int, default=300)
    args = parser.parse_args()
    if args.requests < 1:
        parser.error("--requests must be positive")
    if not 1 <= args.min_delay_ms <= args.max_delay_ms:
        parser.error("delays must satisfy 1 <= min <= max")

    events = make_schedule(
        args.requests, args.seed, args.min_delay_ms, args.max_delay_ms
    )
    print(
        f"seed={args.seed}, requests={args.requests}, attempts={len(events) // 2}, "
        f"delay_ms={args.min_delay_ms}..{args.max_delay_ms}"
    )
    print("Implementation | Accepted attempts | Requests with 2+ accepted")
    for label, simulate in (
        ("Read then write", read_then_write),
        ("Append then check first", append_then_check_first),
    ):
        accepted = simulate(events)
        duplicate_requests = sum(count > 1 for count in accepted.values())
        print(
            f"{label} | {sum(accepted.values())} | "
            f"{duplicate_requests}/{args.requests}"
        )


if __name__ == "__main__":
    main()
