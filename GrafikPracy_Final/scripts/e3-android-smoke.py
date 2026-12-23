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
DB = f"/data/data/{PACKAGE}/databases/RKStorage"
EVIDENCE = Path(os.environ["E3_EVIDENCE"])
EVIDENCE.mkdir(parents=True, exist_ok=True)
PREF = "grafik-pracy-view-preferences-v1"
KEY = "grafik-pracy-v5"

def adb(*args, binary=False, check=True):
    p = subprocess.run(["adb", *args], capture_output=True, check=False, timeout=90)
    if check and p.returncode:
        raise RuntimeError(f"adb {args}: {p.stderr.decode(errors='replace')}")
    return p.stdout if binary else p.stdout.decode(errors="replace").strip()

def dump():
    adb("shell", "uiautomator", "dump", "/sdcard/e3-window.xml")
    return ET.fromstring(adb("exec-out", "cat", "/sdcard/e3-window.xml"))

def find(root, text):
    for node in root.iter("node"):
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

def launch():
    adb("shell", "am", "force-stop", PACKAGE)
    adb("shell", "monkey", "-p", PACKAGE, "1")
    wait("E-mail")

def capture(name):
    (EVIDENCE / (name + ".png")).write_bytes(adb("exec-out", "screencap", "-p", binary=True))
    (EVIDENCE / (name + ".xml")).write_text(ET.tostring(dump(), encoding="unicode"))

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

def verify_keyboard(width, height):
    adb("shell", "wm", "size", f"{width}x{height}")
    adb("shell", "wm", "density", "160")
    launch()
    tap(wait("Hasło"))
    time.sleep(1)
    ime = adb("shell", "dumpsys", "input_method")
    assert re.search(r"(?:mInputShown|mIsInputViewShown|isInputViewShown)=true", ime), "Android keyboard not open"
    for _ in range(10):
        root = dump()
        b = find(root, "KONTYNUUJ JAKO GOŚĆ")
        if b:
            break
        adb("shell", "input", "swipe", str(width//2), str(int(height*.48)),
            str(width//2), str(int(height*.16)), "450")
    else:
        raise AssertionError("Guest action not reachable with keyboard open")
    capture(f"android-login-{width}")
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    # Once the keyboard closes, find the actual action again and navigate.
    tap(wait("KONTYNUUJ JAKO GOŚĆ"))
    tap(wait("Mój tydzień"))
    wait("Podsumowanie tygodnia")
    capture(f"android-summary-{width}")
    print(f"E3 Android {width}dp: keyboard, scroll and navigation PASS", flush=True)

def isolated(airplane, wifi, routes, routes6, connectivity, dummy_link=""):
    defaults = re.findall(r"(?m)^[ \t]*Active default network:[ \t]*([^\r\n]+)", connectivity, re.I)
    dummy_verified = bool(re.search(r"(?m)^\s+dummy\s*$", dummy_link)
                          and re.search(r"(?m)^\d+:\s+dummy0:", dummy_link))
    # Only the kernel's non-transmitting dummy interface may have a default.
    for line in (routes + "\n" + routes6).splitlines():
        if re.match(r"^\s*default\b", line):
            if not dummy_verified or not re.fullmatch(
                    r"\s*default dev dummy0 table dummy0 proto static(?: scope link)?(?: metric \d+)?(?: pref medium)?\s*", line):
                return False
    return (airplane == "1" and wifi == "0"
            and len(defaults) == 1 and defaults[0].strip().lower() in ("none", "null"))

def test_isolation():
    good = "Active default network: none"
    dummy = "3: dummy0: <BROADCAST,NOARP,UP> mtu 1500\n    dummy"
    v4 = "default dev dummy0 table dummy0 proto static scope link"
    v6 = "default dev dummy0 table dummy0 proto static metric 1024 pref medium"
    assert isolated("1", "0", "", "", good)
    assert isolated("1", "0", v4, v6, good, dummy)
    assert not isolated("1", "0", v4, v6, good)
    assert not isolated("1", "0", v4, v6, good, dummy.replace("    dummy", "    tun"))
    assert not isolated("1", "0", v4 + "\ndefault dev eth0", v6, good, dummy)
    assert not isolated("1", "0", v4 + " via 10.0.2.2", v6, good, dummy)
    assert not isolated("1", "0", v4, v6, "Active default network: 100", dummy)
    assert not isolated("1", "0", "default via 10.0.2.2", "", good)
    assert not isolated("1", "0", "", "  default via fe80::1", good)
    assert not isolated("1", "0", "", "", "Active default network: 100")
    assert not isolated("1", "0", "", "", "")
    assert not isolated("1", "0", "", "", good + "\nActive default network: 100")
    assert not isolated("0", "0", "", "", good)
    assert not isolated("1", "1", "", "", good)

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
        routes = adb("shell", "ip", "-4", "route", "show", "table", "all")
        routes6 = adb("shell", "ip", "-6", "route", "show", "table", "all")
        connectivity = adb("shell", "dumpsys", "connectivity")
        dummy_link = adb("shell", "ip", "-details", "link", "show", "dev", "dummy0", check=False)
        if isolated(airplane, wifi, routes, routes6, connectivity, dummy_link):
            print("Emulator network isolation verified", flush=True)
            break
        time.sleep(2)
    else:
        (EVIDENCE / "android-isolation.txt").write_text(repr((airplane, wifi, routes, routes6, connectivity, dummy_link)))
        raise RuntimeError("Cannot verify emulator network isolation; refusing APK installation")
    adb("install", "-g", sys.argv[1])
    launch()
    time.sleep(3)
    expected = seed()
    launch()
    time.sleep(3)
    assert snapshot() == expected, "Baseline failed to preserve the synthetic fixture"
    adb("install", "-r", sys.argv[2])
    for width, height in ((320, 640), (360, 720)):
        verify_keyboard(width, height)
    assert snapshot() == expected, "In-place APK install or UI flow modified persisted schedule or preferences"
    print("E3 synthetic schedule, custom employee and view preferences survived in-place installation", flush=True)
