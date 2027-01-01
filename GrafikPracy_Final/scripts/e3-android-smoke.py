"""E3 smoke test on an isolated Android emulator, never on a physical device."""
import json
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
from pathlib import Path

PACKAGE = "pl.grafikpracy.app"
# Verified in the official v1.56 APK manifest: exported MAIN/LAUNCHER activity.
LAUNCHER = PACKAGE + "/" + PACKAGE + ".MainActivity"
DB = f"/data/data/{PACKAGE}/databases/RKStorage"
EVIDENCE = Path(os.environ["E3_EVIDENCE"])
EVIDENCE.mkdir(parents=True, exist_ok=True)
PREF = "grafik-pracy-view-preferences-v1"
KEY = "grafik-pracy-v5"

def adb(*args, binary=False, check=True):
    p = subprocess.run(["adb", *args], capture_output=True, check=False, timeout=90)
    if check and p.returncode:
        raise RuntimeError(f"adb {args} exit={p.returncode}: stdout={p.stdout.decode(errors='replace')} stderr={p.stderr.decode(errors='replace')}")
    return p.stdout if binary else p.stdout.decode(errors="replace").strip()

def dump():
    adb("shell", "uiautomator", "dump", "/sdcard/e3-window.xml")
    return ET.fromstring(adb("exec-out", "cat", "/sdcard/e3-window.xml"))

def find(root, text, *, clickable=False):
    for node in root.iter("node"):
        if clickable and (node.get("clickable") != "true" or node.get("enabled") != "true"):
            continue
        if text in (node.get("text", "") + " " + node.get("content-desc", "")):
            bounds = [int(x) for x in re.findall(r"\d+", node.get("bounds", ""))]
            if len(bounds) == 4 and bounds[2] > bounds[0] and bounds[3] > bounds[1]:
                return bounds
    return None

def wait(text, seconds=45):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            root = dump()
            if find(root, "BŁĄD APLIKACJI"):
                raise AssertionError("Application crash boundary visible")
            b = find(root, text)
            if b:
                return b
        except (RuntimeError, ET.ParseError):
            pass
        time.sleep(1)
    raise AssertionError(f"Missing visible UI: {text}")

def tap(bounds):
    x1, y1, x2, y2 = bounds
    adb("shell", "input", "tap", str((x1+x2)//2), str((y1+y2)//2))

def launch(label="launch"):
    # Resolve the package's launcher intent explicitly and wait for the activity.
    # A successful adb invocation alone does not prove a specific app started.
    try:
        adb("shell", "am", "force-stop", "--user", "0", PACKAGE)
        result = adb("shell", "am", "start", "-W", "--user", "0", "-n", LAUNCHER,
                     "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER")
        (EVIDENCE / (label + "-start.txt")).write_text(result)
        print(f"{label}: {result}", flush=True)
        if not re.search(r"(?m)^Status: ok[ \t\r]*$", result) or not re.search(
            rf"(?m)^Activity: {re.escape(PACKAGE)}/", result
        ):
            raise AssertionError(f"{label}: package launcher did not report a successful start")
        wait("E-mail", seconds=90)
    except Exception:
        capture_launch_failure(label)
        raise

def capture_launch_failure(label):
    # The runner has already proved isolation and contains only synthetic data.
    # Do not let a failed diagnostic replace the underlying functional failure.
    for name, getter in (
        ("screen.png", lambda: adb("exec-out", "screencap", "-p", binary=True)),
        ("window.xml", lambda: ET.tostring(dump(), encoding="utf-8")),
        ("activity.txt", lambda: adb("shell", "dumpsys", "activity", "activities").encode()),
        ("errors.txt", lambda: adb("logcat", "-d", "-t", "200", "-s", "AndroidRuntime:E", "ReactNativeJS:E").encode()),
    ):
        try:
            (EVIDENCE / (label + "-" + name)).write_bytes(getter())
        except Exception as diagnostic_error:
            print(f"{label}: diagnostic {name} unavailable: {diagnostic_error}", flush=True)

def install_apk(path, *flags):
    result = adb("install", "--user", "0", *flags, path)
    print(f"APK install {' '.join(flags)}: {result}", flush=True)
    if not re.search(r"(?m)^Success[ \t\r]*$", result):
        raise AssertionError("Package installation did not report Success")
    installed = adb("shell", "pm", "path", "--user", "0", PACKAGE)
    if not re.search(r"(?m)^package:/[^\r\n]+\.apk[ \t\r]*$", installed):
        raise AssertionError("Expected package not installed for isolated emulator user 0")
    print(f"Installed package path: {installed}", flush=True)

def capture(name):
    (EVIDENCE / (name + ".png")).write_bytes(adb("exec-out", "screencap", "-p", binary=True))
    root = dump()
    (EVIDENCE / (name + ".xml")).write_text(ET.tostring(root, encoding="unicode"))
    return root

def stop_and_copy(directory):
    adb("shell", "am", "force-stop", PACKAGE)
    local = Path(directory) / "RKStorage"
    adb("pull", DB, str(local))
    for suffix in ("-wal", "-shm"):
        if adb("shell", f"test -f {DB}{suffix} && echo yes", check=False) == "yes":
            adb("pull", DB + suffix, str(local) + suffix)
    return local

def read_values(path):
    with sqlite3.connect(path) as con:
        rows = dict(con.execute("select key, value from catalystLocalStorage where key in (?,?)", (KEY, PREF)))
    return {key: json.loads(rows[key]) for key in (KEY, PREF)}

def seed():
    with tempfile.TemporaryDirectory() as temp:
        path = stop_and_copy(temp)
        with sqlite3.connect(path) as con:
            state = json.loads(con.execute("select value from catalystLocalStorage where key=?", (KEY,)).fetchone()[0])
            state["customPeople"] = {"E3": {"name": "Testowy pracownik E3", "color": "#4f8cff"}}
            state["weeks"] = {"2020-01-06": [
                {"dayIndex": i, "warehouse": "SP3", "shifts": [
                    {"id": f"{i}-{j}", "shift": j, "person": "E3" if i == 0 and j == 1 else None,
                     "manual": True, "locked": False, "warehouse": "SP3"}
                    for j in (1, 2)]} for i in range(7)]}
            prefs = {"viewMode": "cards", "templates": {"table": "classic", "list": "simple", "cards": "modern"},
                     "summaryTemplate": "classic"}
            for key, value in ((KEY, state), (PREF, prefs)):
                con.execute("insert or replace into catalystLocalStorage(key, value) values(?,?)", (key, json.dumps(value)))
            con.commit()
            con.execute("pragma wal_checkpoint(TRUNCATE)")
            con.execute("pragma journal_mode=DELETE")
        upload = "/data/local/tmp/grafik-e3-fixture.db"
        adb("push", str(path), upload)
        # Existing destination file is owned by the app. Preserve the inode and SELinux context.
        adb("shell", f"cat {upload} > {DB} && rm -f {DB}-wal {DB}-shm {upload}")
        return state["weeks"], state["customPeople"], prefs

def snapshot():
    with tempfile.TemporaryDirectory() as temp:
        state = read_values(stop_and_copy(temp))
    return state[KEY]["weeks"], state[KEY]["customPeople"], state[PREF]

def require_keyboard():
    ime = adb("shell", "dumpsys", "input_method")
    assert re.search(r"(?:mInputShown|mIsInputViewShown|isInputViewShown)=true", ime), "Android keyboard not open"

def verify_keyboard(width, height):
    adb("shell", "wm", "size", f"{width}x{height}")
    adb("shell", "wm", "density", "160")
    launch(f"candidate-{width}")
    tap(wait("Hasło"))
    time.sleep(1)
    require_keyboard()
    # UIAutomator also reports nodes behind the IME. Always scroll in the
    # form's left gutter, away from inputs and above the docked keyboard.
    x = str(width // 10)
    for _ in range(2):
        adb("shell", "input", "swipe", x, str(int(height*.46)), x, str(int(height*.12)), "450")
        time.sleep(.5)
    guest = "KONTYNUUJ JAKO GOŚĆ"
    login = capture(f"android-login-{width}")
    button = find(login, guest, clickable=True)
    assert button, "Guest action not reachable with keyboard open"
    left, top, right, bottom = button
    assert bottom - top >= 40, f"Guest button clipped: {button}"
    # A single real tap at the bottom edge must reach the app with the IME
    # still open. No Back, retry or second tap can conceal a blocked button.
    require_keyboard()
    adb("shell", "input", "tap", str((left + right) // 2), str(bottom - 1))
    wait("Teraz")
    dashboard = capture(f"android-guest-{width}")
    assert find(dashboard, "Teraz") and not find(dashboard, guest), "Guest dashboard did not open"
    tap(wait("Mój tydzień"))
    wait("Podsumowanie tygodnia")
    capture(f"android-summary-{width}")
    print(f"E3 Android {width}dp: keyboard, scroll and navigation PASS", flush=True)

def isolation_checks(airplane, wifi, routes, routes6, connectivity, dummy_link="", *, wifi_status=""):
    defaults = re.findall(r"(?m)^[ \t]*Active default network:[ \t]*([^\r\n]+)", connectivity, re.I)
    networks = re.findall(r"(?m)^[ \t]*Current Networks:[ \t]*\r?\n([\s\S]*?)(?=^[ \t]*Status for known UIDs:)", connectivity)
    dummy_verified = bool(re.search(r"(?m)^[ \t]+dummy(?:[ \t]+[^\r\n]*)?$", dummy_link)
                          and re.search(r"(?m)^\d+:[ \t]+dummy0:", dummy_link))
    rejected = []
    for line in (routes + "\n" + routes6).splitlines():
        line = line.strip()
        if not line:
            continue
        devs = re.findall(r"\bdev[ \t]+(\S+)", line)
        safe = False
        if not re.search(r"\b(?:via|nexthop|encap)\b", line):
            if devs == ["lo"]:
                safe = bool(re.match(r"^(?:local|broadcast) (?:127\.[0-9.]+(?:/8)?|::1)(?: |$)", line))
            elif devs == ["dummy0"] and dummy_verified:
                if line.startswith("default "):
                    safe = bool(re.fullmatch(r"default dev dummy0 table dummy0 proto static(?: scope link)?(?: metric \d+)?(?: pref medium)?", line))
                else:
                    safe = bool(re.match(r"^(?:(?:local|multicast) )?(?:fe80:[0-9a-f:]+(?:/64)?|ff00::/8) dev dummy0(?: |$)", line, re.I))
        if not safe:
            rejected.append(line)
    # Android WifiSettingsStore records 3 when Wi-Fi is disabled by airplane mode.
    # Require the live service's independent disabled report as well as an off setting.
    # Source: AOSP Android 15 WifiSettingsStore.java, WIFI_DISABLED_APM_ON.
    wifi_state_lines = re.findall(r"(?m)^[ \t]*Wifi is (enabled|disabled)[ \t]*$", wifi_status)
    return {
        "airplane": airplane == "1",
        "wifi": (wifi == "0" or (wifi == "3" and airplane == "1")) and wifi_state_lines == ["disabled"],
        "default_network": len(defaults) == 1 and defaults[0].strip().lower() in ("none", "null"),
        "current_networks": len(networks) == 1 and not networks[0].strip(),
        "routes": not rejected, "rejected_routes": rejected,
        "dummy_verified": dummy_verified,
    }

def isolated(airplane, wifi, routes, routes6, connectivity, dummy_link="", *, wifi_status=""):
    checks = isolation_checks(airplane, wifi, routes, routes6, connectivity, dummy_link, wifi_status=wifi_status)
    return all(checks[key] for key in ("airplane", "wifi", "default_network", "current_networks", "routes"))

def test_isolation():
    good = "Active default network: none\nCurrent Networks:\n\nStatus for known UIDs:\nmDefaultNetwork=null"
    dummy = "3: dummy0: <BROADCAST,NOARP,UP> mtu 1500\n    dummy addrgenmode eui64 numtxqueues 1 numrxqueues 1 gso_max_size 65536 gso_max_segs 65535"
    v4 = "default dev dummy0 table dummy0 proto static scope link\nlocal 127.0.0.0/8 dev lo\nlocal 127.0.0.1 dev lo\nbroadcast 127.255.255.255 dev lo"
    v6 = "fe80::/64 dev dummy0 table dummy0 proto kernel metric 256 pref medium\ndefault dev dummy0 table dummy0 proto static metric 1024 pref medium\nlocal ::1 dev lo\nlocal fe80::1846:51ff:fe43:abc1 dev dummy0\nmulticast ff00::/8 dev dummy0"
    disabled = "Wifi is disabled\nWifi scanning is only available when wifi is enabled"
    def check(*args):
        return isolated(*args, wifi_status=disabled)
    assert check("1", "0", "", "", good)
    assert check("1", "0", v4, v6, good, dummy)
    for bad in ("tun", "dummy_fake"):
        assert not check("1", "0", v4, v6, good, dummy.replace("    dummy ", "    " + bad + " "))
    assert not check("1", "0", v4, v6, good)
    for bad in ("default dev eth0", "10.0.2.0/24 dev eth0", "192.168.1.0/24 dev wlan0", "default via 10.0.2.2 dev dummy0", "default dev dummy0 table main"):
        assert not check("1", "0", v4 + "\n" + bad, v6, good, dummy)
    assert not check("1", "0", v4, v6 + "\ndefault via fe80::1", good, dummy)
    assert not check("1", "0", v4, v6, good.replace("none", "100"), dummy)
    assert not check("1", "0", v4, v6, good.replace("Current Networks:\n", "Current Networks:\n  NetworkAgentInfo wlan0\n"), dummy)
    assert not check("1", "0", "", "", "Active default network: none")
    assert not check("1", "0", "", "", good + "\nActive default network: 100")
    assert not check("0", "0", "", "", good)
    assert not check("1", "1", "", "", good)
    assert check("1", "3", v4, v6, good, dummy)
    assert not check("0", "3", v4, v6, good, dummy)
    assert not check("1", "2", v4, v6, good, dummy)
    assert not check("1", "unknown", v4, v6, good, dummy)
    assert not check("1", "3", v4 + "\ndefault dev wlan0", v6, good, dummy)
    for status in ("", "Wifi is enabled", "Wifi is disabled\nWifi is enabled", "unknown"):
        assert not isolated("1", "3", v4, v6, good, dummy, wifi_status=status)
        assert not isolated("1", "0", v4, v6, good, dummy, wifi_status=status)


if __name__ == "__main__":
    test_isolation()
    assert adb("shell", "getprop", "ro.kernel.qemu") == "1", "Refuse to run on a real device"
    adb("root")
    # adbd restarts after root; boot_completed alone does not imply service readiness.
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        try:
            if (adb("get-state") == "device"
                    and adb("shell", "id", "-u") == "0"
                    and adb("shell", "getprop", "sys.boot_completed") == "1"
                    and all("found" in adb("shell", "service", "check", name)
                            and "not found" not in adb("shell", "service", "check", name)
                            for name in ("package", "activity", "connectivity", "wifi"))):
                break
        except (RuntimeError, subprocess.TimeoutExpired):
            pass
        time.sleep(2)
    else:
        raise RuntimeError("Emulator root/boot/system services not ready")
    # All requests, including GPS/auth, must stay off the live services.
    adb("shell", "cmd", "connectivity", "airplane-mode", "enable")
    adb("shell", "svc", "wifi", "disable")
    phone = adb("shell", "service", "check", "phone")
    if phone.endswith(": found"):
        adb("shell", "svc", "data", "disable")
    elif not phone.endswith(": not found"):
        raise RuntimeError(f"Unknown telephony service status: {phone}")
    else:
        print("Emulator has no phone service; verifying isolation independently", flush=True)
    # Fail closed: verify airplane mode, Wi-Fi and routes before installing any app.
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        airplane = adb("shell", "settings", "get", "global", "airplane_mode_on")
        wifi = adb("shell", "settings", "get", "global", "wifi_on")
        wifi_status = adb("shell", "cmd", "wifi", "status")
        routes = adb("shell", "ip", "-4", "route", "show", "table", "all")
        routes6 = adb("shell", "ip", "-6", "route", "show", "table", "all")
        connectivity = adb("shell", "dumpsys", "connectivity")
        dummy_link = adb("shell", "ip", "-details", "link", "show", "dev", "dummy0", check=False)
        if isolated(airplane, wifi, routes, routes6, connectivity, dummy_link, wifi_status=wifi_status):
            print("Emulator network isolation verified", flush=True)
            break
        time.sleep(2)
    else:
        (EVIDENCE / "android-isolation.txt").write_text(repr((airplane, wifi, routes, routes6, connectivity, dummy_link, wifi_status)))
        print(json.dumps(isolation_checks(airplane, wifi, routes, routes6, connectivity, dummy_link, wifi_status=wifi_status)), flush=True)
        raise RuntimeError("Cannot verify emulator network isolation; refusing APK installation")
    assert adb("shell", "am", "get-current-user") == "0", "Expected isolated emulator owner user"
    install_apk(sys.argv[1], "-g")
    launch("baseline-cold")
    time.sleep(3)
    expected = seed()
    launch("baseline-seeded")
    time.sleep(3)
    assert snapshot() == expected, "Baseline failed to preserve the synthetic fixture"
    install_apk(sys.argv[2], "-r")
    for width, height in ((320, 640), (360, 720)):
        verify_keyboard(width, height)
    assert snapshot() == expected, "In-place APK install or UI flow modified persisted schedule or preferences"
    print("E3 synthetic schedule, custom employee and view preferences survived in-place installation", flush=True)
