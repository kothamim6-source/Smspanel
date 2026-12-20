import os
import sys
import re
import json
import time
import asyncio

DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/134.0.0.0 Safari/537.36"
)

STEALTH_INIT_SCRIPT = (
    "Object.defineProperty(navigator, 'webdriver', {get: () => undefined});\n"
    "if (!window.chrome) { window.chrome = { runtime: {} }; }\n"
)

_PERSISTENT_FB_COOKIES = {
    "c_user", "xs", "datr", "sb", "fr", "dbln", "wd", "presence", "ps_l", "ps_n", "oo"
}


def get_thread_event_loop():
    """থ্রেডের জন্য নিরাপদ অ্যাসিঙ্ক ইভেন্ট লুপ রিটার্ন করে"""
    if sys.platform == "win32":
        try:
            if not isinstance(asyncio.get_event_loop_policy(), asyncio.WindowsProactorEventLoopPolicy):
                asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())
        except Exception:
            pass
    try:
        loop = asyncio.get_event_loop()
        if loop.is_closed():
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)
    except RuntimeError:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
    return loop


def safely_close_loop(loop):
    """পেন্ডিং টাস্ক বাতিল করে নিরাপদে ইভেন্ট লুপ বন্ধ করে"""
    if not loop or loop.is_closed():
        return
    try:
        pending = [t for t in asyncio.all_tasks(loop) if not t.done()]
        for task in pending:
            task.cancel()
        if pending and not loop.is_closed():
            loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
        loop.close()
    except Exception:
        pass


def natural_sort_key(account):
    """প্রোফাইল নাম অনুযায়ী ন্যাচারাল সর্টিং"""
    name = str(account.get("name") or account.get("id") or "")
    return [int(text) if text.isdigit() else text.lower() for text in re.split(r"(\d+)", name)]


def get_next_profile_number(accounts):
    """পরবর্তী প্রোফাইল নম্বর জেনারেট করে"""
    if not accounts:
        return 1
    existing_nums = [len(accounts)]
    for acc in accounts:
        name = str(acc.get("name", ""))
        nums = re.findall(r"\d+", name)
        if nums:
            existing_nums.append(int(nums[-1]))
        acc_id = str(acc.get("id", ""))
        id_tail = re.search(r"_(\d+)$", acc_id)
        if id_tail:
            existing_nums.append(int(id_tail.group(1)))
    return max(existing_nums, default=0) + 1


def setup_playwright_env():
    """লোকাল pw_browsers ফোল্ডারে ব্রাউজার থাকলে সেটিকে Playwright পাথ হিসেবে সেট করে"""
    if getattr(sys, "frozen", False):
        base_dir = os.path.dirname(sys.executable)
    else:
        base_dir = os.path.dirname(os.path.abspath(__file__))
    pw_browser_path = os.path.join(base_dir, "pw_browsers")
    if os.path.exists(pw_browser_path) and os.listdir(pw_browser_path):
        os.environ["PLAYWRIGHT_BROWSERS_PATH"] = pw_browser_path


def cleanup_profile_locks(user_data_dir):
    """লক ফাইল ডিলিট করে ব্রাউজার আটকে যাওয়া বা ক্র্যাশ হওয়া রোধ করে"""
    for f in ["SingletonLock", "SingletonCookie", "SingletonSocket", "DevToolsActivePort", "lockfile"]:
        file_path = os.path.join(user_data_dir, f)
        if os.path.exists(file_path):
            try:
                os.remove(file_path)
            except Exception:
                pass


def format_proxy(proxy_raw):
    """প্রক্সি স্ট্রিংকে Playwright ফরম্যাটে রূপান্তর করে"""
    if not proxy_raw or str(proxy_raw).strip().lower() in ["nan", "none", ""]:
        return None
    raw_str = str(proxy_raw).strip()
    low = raw_str.lower()
    if low.startswith("socks5://"):
        scheme = "socks5"
    elif low.startswith("socks4://"):
        scheme = "socks4"
    elif low.startswith("https://"):
        scheme = "https"
    else:
        scheme = "http"

    clean_proxy = re.sub(r"^(?:https?|socks[45])://", "", raw_str, flags=re.IGNORECASE).strip()

    if "@" in clean_proxy:
        left_part, right_part = clean_proxy.rsplit("@", 1)
        left_bits = left_part.split(":", 1)
        right_bits = right_part.split(":", 1)
        if len(left_bits) == 2 and len(right_bits) == 2:
            if left_bits[1].isdigit() and not right_bits[1].isdigit():
                host_bits, auth_bits = left_bits, right_bits
            else:
                auth_bits, host_bits = left_bits, right_bits
            return {
                "server": f"{scheme}://{host_bits[0]}:{host_bits[1]}",
                "username": auth_bits[0],
                "password": auth_bits[1],
            }

    parts = clean_proxy.split(":")
    if len(parts) == 2:
        return {"server": f"{scheme}://{parts[0]}:{parts[1]}"}
    if len(parts) == 4:
        return {
            "server": f"{scheme}://{parts[0]}:{parts[1]}",
            "username": parts[2],
            "password": parts[3],
        }
    return None


def sanitize_cookies(cookie_data):
    """JSON, Netscape বা key=value কুকিজ স্ট্রিংকে Playwright কুকিজ লিস্টে রূপান্তর করে (দীর্ঘমেয়াদী মেয়াদসহ)"""
    cookies_list = []
    if not cookie_data or str(cookie_data).strip().lower() in ["nan", "none", ""]:
        return cookies_list

    default_exp = int(time.time()) + 180 * 86400

    if isinstance(cookie_data, str):
        cookie_data = cookie_data.strip()
        if (cookie_data.startswith('"') and cookie_data.endswith('"')) or (
            cookie_data.startswith("'") and cookie_data.endswith("'")
        ):
            cookie_data = cookie_data[1:-1].strip()

        if (cookie_data.startswith("[") and cookie_data.endswith("]")) or (
            cookie_data.startswith("{") and cookie_data.endswith("}")
        ):
            try:
                loaded = json.loads(cookie_data)
                if isinstance(loaded, dict):
                    if isinstance(loaded.get("cookies"), list):
                        cookie_data = loaded["cookies"]
                    else:
                        cookie_data = [loaded]
                else:
                    cookie_data = loaded
            except Exception:
                cookie_data = []
        elif "\t" in cookie_data and ("\n" in cookie_data or cookie_data.count("\t") >= 6):
            for line in cookie_data.splitlines():
                line = line.strip()
                if not line or line.startswith("#"):
                    continue
                cols = line.split("\t")
                if len(cols) >= 7:
                    dom = cols[0].strip().lower()
                    if "facebook.com" in dom:
                        dom = ".facebook.com"
                    cname = cols[5].strip()
                    if cname:
                        item = {
                            "name": cname,
                            "value": cols[6].strip(),
                            "domain": dom or ".facebook.com",
                            "path": cols[2].strip() or "/",
                            "secure": True if (cols[3].strip().upper() == "TRUE" or cname in _PERSISTENT_FB_COOKIES) else False,
                        }
                        try:
                            exp_val = float(cols[4].strip())
                            item["expires"] = exp_val if exp_val > 0 else default_exp
                        except Exception:
                            item["expires"] = default_exp
                        cookies_list.append(item)
            if cookies_list:
                return cookies_list
        else:
            for item_str in cookie_data.replace("\n", ";").split(";"):
                if "=" in item_str:
                    k, v = item_str.strip().split("=", 1)
                    cname = k.strip()
                    if cname:
                        item = {
                            "name": cname,
                            "value": v.strip(),
                            "domain": ".facebook.com",
                            "path": "/",
                            "expires": default_exp,
                            "secure": True,
                        }
                        if cname in ("c_user", "xs", "datr", "sb", "fr"):
                            item["sameSite"] = "None"
                        cookies_list.append(item)
            return cookies_list

    if isinstance(cookie_data, dict) and isinstance(cookie_data.get("cookies"), list):
        cookie_data = cookie_data["cookies"]

    if isinstance(cookie_data, list):
        for c in cookie_data:
            if isinstance(c, dict) and c.get("name"):
                cname = str(c.get("name", "")).strip()
                if not cname:
                    continue
                domain_val = str(c.get("domain") or ".facebook.com").strip().lower()
                if "facebook.com" in domain_val:
                    domain_val = ".facebook.com"
                elif not domain_val.startswith(".") and domain_val.count(".") == 1:
                    domain_val = "." + domain_val

                raw_val = c.get("value")
                item = {
                    "name": cname,
                    "value": str(raw_val if raw_val is not None else "").strip(),
                    "domain": domain_val,
                    "path": str(c.get("path") or "/").strip() or "/",
                }
                raw_same_site = str(c.get("sameSite") or "").strip().lower()
                if raw_same_site == "strict":
                    item["sameSite"] = "Strict"
                elif raw_same_site == "lax":
                    item["sameSite"] = "Lax"
                elif raw_same_site in ("none", "no_restriction"):
                    item["sameSite"] = "None"
                    item["secure"] = True
                if c.get("secure") is True or (cname in _PERSISTENT_FB_COOKIES and c.get("secure") is not False):
                    item["secure"] = True
                if c.get("httpOnly") is True:
                    item["httpOnly"] = True

                raw_exp = c.get("expires", c.get("expirationDate"))
                try:
                    exp_num = float(raw_exp) if raw_exp is not None else -1
                except (ValueError, TypeError):
                    exp_num = -1
                if exp_num > 0:
                    item["expires"] = exp_num
                elif cname in _PERSISTENT_FB_COOKIES:
                    item["expires"] = default_exp

                cookies_list.append(item)
    return cookies_list


def extract_clean_fb_cookies_json(all_cookies):
    """Playwright কুকিজ লিস্ট থেকে মূল অ্যাকাউন্টের স্থায়ী Facebook JSON কুকিজ (i_user বাদে) তৈরি করে"""
    if not isinstance(all_cookies, list) or not all_cookies:
        return ""
    default_exp = int(time.time()) + 180 * 86400
    cleaned = []
    has_c_user = False
    has_xs = False

    for c in all_cookies:
        if not isinstance(c, dict):
            continue
        dom = str(c.get("domain") or "").lower()
        if "facebook.com" not in dom and "messenger.com" not in dom:
            continue
        cname = str(c.get("name") or "").strip()
        cval = str(c.get("value") or "")
        if not cname or cname == "i_user":
            continue
        if cname == "c_user" and cval.strip().isdigit():
            has_c_user = True
        elif cname == "xs" and cval.strip():
            has_xs = True

        entry = {
            "name": cname,
            "value": cval,
            "domain": ".facebook.com" if "facebook.com" in dom else dom,
            "path": c.get("path") or "/",
            "secure": bool(c.get("secure", cname in _PERSISTENT_FB_COOKIES)),
            "httpOnly": bool(c.get("httpOnly", False)),
        }
        same_site = c.get("sameSite")
        if same_site in ("Strict", "Lax", "None"):
            entry["sameSite"] = same_site
            if same_site == "None":
                entry["secure"] = True
        raw_exp = c.get("expires")
        try:
            exp_num = float(raw_exp) if raw_exp is not None else -1
        except (ValueError, TypeError):
            exp_num = -1
        entry["expires"] = exp_num if exp_num > 0 else default_exp
        cleaned.append(entry)

    if has_c_user and has_xs and cleaned:
        return json.dumps(cleaned, ensure_ascii=False)
    return ""


def extract_c_user_from_cookies(cookie_data):
    """কুকিজ স্ট্রিং বা লিস্ট থেকে c_user (Facebook UID) বের করে"""
    parsed = sanitize_cookies(cookie_data)
    for c in parsed:
        if c.get("name") == "c_user":
            val = str(c.get("value", "")).strip()
            if val.isdigit():
                return val
    return ""


async def seed_context_cookies_if_needed(context, account_id, cookies_str="", base_dir="browser_sessions"):
    """পেজ ভিজিটের আগেই সেভড কুকিজ/state.json লোড করে যাতে আইডি চলে আসে এবং বারবার লগইন না চায়"""
    try:
        existing = await context.cookies()
    except Exception:
        existing = []

    existing_c_user = next(
        (str(c.get("value", "")).strip() for c in existing if c.get("name") == "c_user" and str(c.get("value", "")).strip().isdigit()),
        "",
    )
    existing_has_xs = any(c.get("name") == "xs" and str(c.get("value", "")).strip() for c in existing)

    parsed_from_db = sanitize_cookies(cookies_str)
    parsed_c_user = next(
        (str(c.get("value", "")).strip() for c in parsed_from_db if c.get("name") == "c_user" and str(c.get("value", "")).strip().isdigit()),
        "",
    )
    parsed_has_xs = any(c.get("name") == "xs" and str(c.get("value", "")).strip() for c in parsed_from_db)

    if existing_c_user and existing_has_xs:
        if parsed_c_user and parsed_has_xs and parsed_c_user != existing_c_user:
            try:
                await context.add_cookies(parsed_from_db)
                return True
            except Exception:
                return False
        return False

    state_cookies = []
    if account_id:
        state_path = os.path.join(base_dir, str(account_id), "state.json")
        if os.path.exists(state_path):
            try:
                with open(state_path, "r", encoding="utf-8") as f:
                    state_data = json.load(f)
                state_cookies = sanitize_cookies(state_data)
            except Exception:
                state_cookies = []

    state_c_user = next(
        (str(c.get("value", "")).strip() for c in state_cookies if c.get("name") == "c_user" and str(c.get("value", "")).strip().isdigit()),
        "",
    )
    state_has_xs = any(c.get("name") == "xs" and str(c.get("value", "")).strip() for c in state_cookies)

    cookies_to_add = []
    if parsed_from_db and parsed_has_xs:
        cookies_to_add = parsed_from_db
    elif state_cookies and state_has_xs and (not parsed_c_user or not state_c_user or parsed_c_user == state_c_user):
        cookies_to_add = state_cookies
    elif parsed_from_db:
        # xs না থাকলেও datr/sb/c_user/dbln থাকলে তা লোড করলে আইডি অটোমেটিক শো করে ও পাসওয়ার্ড দিয়ে লগইন হয়
        cookies_to_add = parsed_from_db
    elif state_cookies:
        cookies_to_add = state_cookies

    if cookies_to_add:
        try:
            await context.add_cookies(cookies_to_add)
            return True
        except Exception:
            pass
    return False


def append_textbox_line(textbox, text, tag=None, max_lines=350):
    """GUI কনসোলে টেক্সট যোগ করে এবং max_lines-এর বেশি হলে পুরোনো লাইন অটো-মুছে হালকা রাখে"""
    textbox.configure(state="normal")
    if tag:
        textbox.insert("end", text, tag)
    else:
        textbox.insert("end", text)
    try:
        line_count = int(textbox.index("end-1c").split(".")[0])
        if line_count > max_lines:
            textbox.delete("1.0", f"{line_count - max_lines + 1}.0")
    except Exception:
        pass
    textbox.see("end")
    textbox.configure(state="disabled")


def auto_trim_log_files(max_mb=2.0, keep_lines=500):
    """লগ ফাইল অতিরিক্ত বড় হলে শেষের নির্দিষ্ট লাইন রেখে ডিস্ক স্পেস হালকা রাখে"""
    max_bytes = int(max_mb * 1024 * 1024)
    for log_name in ("app_runtime.log", "checker_activity.log"):
        if os.path.exists(log_name):
            try:
                if os.path.getsize(log_name) > max_bytes:
                    with open(log_name, "r", encoding="utf-8", errors="ignore") as f:
                        lines = f.readlines()[-keep_lines:]
                    with open(log_name, "w", encoding="utf-8", errors="ignore") as f:
                        f.writelines(lines)
            except Exception:
                pass