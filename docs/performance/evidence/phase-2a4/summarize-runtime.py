"""Persist aggregate evidence from a verified GitHub Actions artifact."""
import argparse
import json
import re
import zipfile
from pathlib import Path


def timing(operations):
    return {
        name: {
            "attempted": row["attempted"], "succeeded": row["succeeded"], "failed": row["failed"],
            "errorRate": row["errorRate"], "failureTypes": row["errors"],
            "latencyMs": row.get("measurements", {}).get("elapsedMs"),
            "responseBytes": row.get("measurements", {}).get("responseBytes"),
            "queueMs": row.get("measurements", {}).get("queueMs"),
        }
        for name, row in operations.items()
    }


def nonempty_stats(groups):
    return {name: {key: value for key, value in stages.items() if value.get('n')}
            for name, stages in groups.items() if any(value.get('n') for value in stages.values())}


def mib(value):
    return round(value / 1048576, 2) if isinstance(value, (int, float)) else None


def minutes(observations, started_at, peak_field):
    groups = {}
    for sample in observations:
        if sample["at"] < started_at:
            continue
        minute = (sample["at"] - started_at) // 60000
        row = groups.setdefault(minute, {})
        for field in peak_field:
            value = mib(sample.get(field))
            if value is not None:
                row["peak_" + field + "_MiB"] = max(value, row.get("peak_" + field + "_MiB", 0))
    return groups


def summarize(archive, layout):
    root = f"{layout}/"
    db_report = archive.read(root + "postgres.txt").decode().splitlines()
    memory = re.search(r"memory=(\d+) cpu=(\d+)", db_report[0])
    db = {
        "oom": "oom=true" in db_report[0],
        "restarts": int(re.search(r"restart=(\d+)", db_report[0])[1]),
        "limitMiB": mib(int(memory[1])) if memory else None,
        "vcpu": int(memory[2]) / 10**9 if memory else None,
        "peakMiB": mib(int(db_report[1])) if len(db_report) > 1 and db_report[1].isdigit() else None
    }
    try:
        data = json.loads(archive.read(root + "runtime.json"))
    except KeyError:
        return {"status": "Incomplete", "reason": "Benchmark driver exited without a report.", "postgres": db}
    profile = data.get("summary", {})
    workload = profile.get("mixed", {})
    phases = data.get("phases", {})
    windows = profile.get("windows", {})
    cgroup = windows.get("mixedLate", {}).get("container", {}).get("current", {})
    start = phases.get("mixed", {}).get("startAt")
    obs = data.get("observations", {})
    counters = [row for row in obs.get("database", []) if start and row["at"] >= start and "wal" in row]
    db["maxLockWaiters"] = max((int(row["lock_waiters"]) for row in counters), default=None)
    db["maxConnections"] = max((int(row["connections"]) for row in counters), default=None)
    if len(counters) > 1:
        def lsn(value):
            high, low = value.split("/")
            return (int(high, 16) << 32) + int(low, 16)
        db["observedWalBytes"] = lsn(counters[-1]["wal"]) - lsn(counters[0]["wal"])
        temp_deltas = [int(after["temp_bytes"]) - int(before["temp_bytes"])
                       for before, after in zip(counters, counters[1:])]
        db["tempCounterReset"] = any(delta < 0 for delta in temp_deltas)
        db["observedTempBytes"] = sum(temp_deltas) if not db["tempCounterReset"] else None
        for field, key in [("blks_read", "observedBlocksRead"), ("blks_hit", "observedBufferHits"),
                           ("tup_updated", "observedRowsUpdated")]:
            delta = int(counters[-1][field]) - int(counters[0][field])
            db[key] = delta if delta >= 0 and not db["tempCounterReset"] else None
        if counters[0].get("cpuUsec") is not None and counters[-1].get("cpuUsec") is not None:
            db["observedCpuUsec"] = counters[-1]["cpuUsec"] - counters[0]["cpuUsec"]
    warm = {}
    for name in ("cart", "bootstrap"):
        values = sorted(row["elapsedMs"] for row in data.get("events", [])
                        if row["stage"] == "warm" and row["name"] == name and row["status"] == "ok")
        count = len(values)
        if count:
            warm[name] = {"succeeded": count, "p50": values[(count - 1) // 2],
                          "p95": values[(95 * count + 99) // 100 - 1] if count >= 20 else None}
    return {
        "status": data["status"], "appCommit": data.get("appCommit"), "dataset": data.get("dataset"),
        "fixtureCounts": data.get("counts"), "schedule": data.get("schedule"), "startup": data.get("startup"),
        "engine": {"appImage": data.get("image"), "postgres": data.get("postgres")},
        "storageBytes": data.get("storage"),
        "setupError": data.get("setupError"), "workloadError": data.get("workloadError"),
        "appLimits": data.get("limits"), "startupCgroupMiB": mib(profile.get("windows", {}).get("startup", {})
                                                             .get("container", {}).get("current", {}).get("max")),
        "appPeakMiB": {k: mib(profile.get("peak", {}).get(k)) for k in ("container", "rss", "heap", "external", "arrayBuffers")},
        "appSteadyLateMiB": mib(cgroup.get("p50")), "appOOM": data.get("container"), "heapFatal": obs.get("heapFatal"),
        "memoryWindowsMiB": {
            name: {"containerMedian": mib(windows[name].get("container", {}).get("current", {}).get("p50")),
                   "heapMedian": mib(windows[name].get("process", {}).get("heapUsed", {}).get("p50")),
                   "externalMedian": mib(windows[name].get("process", {}).get("external", {}).get("p50"))}
            for name in ("setup", "mixedEarly", "mixedLate", "recovery") if name in windows
        },
        "appCgroupEvents": profile.get("kernelEvents"), "appCpuUsec": profile.get("cpuUsageUsec"),
        "appCpuThrottledPeriods": profile.get("cpuThrottled"),
        "limitVerified": profile.get("verifiedLimit"), "postgres": db, "assertions": data.get("assertions"),
        "mixedSeconds": workload.get("elapsedMs", 0) / 1000, "mixed": timing(workload.get("operations", {})),
        "warm": warm, "requestsPerSecond": workload.get("successfulRequestsPerSecond"),
        "masterIsolated": timing({"master": profile["masterIsolated"]}) if profile.get("masterIsolated") else None,
        "plannedMisses": data.get("missed"), "cache": profile.get("cacheMixed"), "gc": profile.get("gc"),
        "dbStages": nonempty_stats(profile.get("timing", {})), "writeDbStages": nonempty_stats(profile.get("writeTiming", {})),
        "perMinute": {
            "app": minutes(obs.get("cgroup", []), start, ["current"]) if start else {},
            "runtime": minutes(obs.get("runtime", []), start, ["rss", "heapUsed", "external"]) if start else {},
            "postgres": minutes(obs.get("database", []), start, ["memory"]) if start else {},
        }
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", type=int, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("archive", type=Path, nargs="+")
    config = parser.parse_args()
    evidence = {}
    for archive_file in config.archive:
        with zipfile.ZipFile(archive_file) as archive:
            modes = [mode for mode in ("legacy", "split") if f"{mode}/postgres.txt" in archive.namelist()]
            assert modes, f"Unexpected archive layout: {archive_file}"
            evidence[archive_file.stem] = {mode: summarize(archive, mode) for mode in modes}
    bundle = {"run": config.run, "artifacts": evidence}
    config.output.write_text(json.dumps(bundle, indent=2, ensure_ascii=False) + "\n")
