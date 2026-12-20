import os
import json
import shutil
import threading
import time
from utils import get_next_profile_number

DB_FILE = "accounts_db.json"
LEGACY_ACCOUNTS_FILE = "accounts.json"
PAGES_FILE = "pages_db.json"
FOLDERS_FILE = "folders_db.json"
SESSIONS_DIR = "browser_sessions"

GARBAGE_PAGE_NAMES = {
    "create new account",
    "إنشاء حساب جديد",
    "sign up",
    "log in",
    "login",
    "forgotten password?",
    "forgotten password",
    "forgot password?",
    "create a page",
    "create page",
    "not you?",
    "learn more",
}

db_lock = threading.RLock()


def _atomic_json_dump(file_path, data):
    temp_file = f"{file_path}.tmp"
    try:
        with open(temp_file, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)

        success = False
        for _ in range(3):
            try:
                os.replace(temp_file, file_path)
                success = True
                break
            except (PermissionError, OSError):
                time.sleep(0.05)

        if not success:
            with open(file_path, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=2, ensure_ascii=False)
            if os.path.exists(temp_file):
                try:
                    os.remove(temp_file)
                except Exception:
                    pass
    except Exception:
        if os.path.exists(temp_file):
            try:
                os.remove(temp_file)
            except Exception:
                pass


def ensure_db_files():
    with db_lock:
        os.makedirs(SESSIONS_DIR, exist_ok=True)
        if not os.path.exists(DB_FILE):
            initial_data = []
            if os.path.exists(LEGACY_ACCOUNTS_FILE):
                try:
                    with open(LEGACY_ACCOUNTS_FILE, "r", encoding="utf-8") as f:
                        loaded = json.load(f)
                        if isinstance(loaded, list):
                            initial_data = loaded
                except Exception:
                    pass
            _atomic_json_dump(DB_FILE, initial_data)

        if not os.path.exists(PAGES_FILE):
            _atomic_json_dump(PAGES_FILE, [])

        if not os.path.exists(FOLDERS_FILE):
            _atomic_json_dump(FOLDERS_FILE, ["Main", "New IDs", "Dead-Issues"])


def load_accounts():
    ensure_db_files()
    with db_lock:
        try:
            with open(DB_FILE, "r", encoding="utf-8") as f:
                accounts = json.load(f)
                if not isinstance(accounts, list):
                    return []

                updated = False
                for acc in accounts:
                    if not isinstance(acc, dict):
                        continue
                    if not acc.get("folder"):
                        acc["folder"] = "Main"
                        updated = True
                    if acc.get("folder") == "Dead/Issues":
                        acc["folder"] = "Dead-Issues"
                        updated = True
                    if "fb_uid" not in acc or (not acc.get("fb_uid") and acc.get("email")):
                        acc["fb_uid"] = acc.get("email", "")
                        updated = True
                    if "pages" not in acc:
                        acc["pages"] = []
                        updated = True
                    if "two_factor_secret" not in acc:
                        acc["two_factor_secret"] = ""
                        updated = True

                if updated:
                    _atomic_json_dump(DB_FILE, accounts)
                return accounts
        except Exception:
            return []


def save_accounts(accounts):
    with db_lock:
        _atomic_json_dump(DB_FILE, accounts)


def get_all_folders():
    ensure_db_files()
    with db_lock:
        folders = ["Main", "New IDs", "Dead-Issues"]
        try:
            with open(FOLDERS_FILE, "r", encoding="utf-8") as f:
                saved = json.load(f)
                if isinstance(saved, list):
                    for sf in saved:
                        sf_clean = "Dead-Issues" if sf == "Dead/Issues" else str(sf).strip()
                        if sf_clean and sf_clean not in folders:
                            folders.append(sf_clean)
        except Exception:
            pass

        for acc in load_accounts():
            f_val = acc.get("folder")
            if f_val:
                f_clean = "Dead-Issues" if f_val == "Dead/Issues" else str(f_val).strip()
                if f_clean and f_clean not in folders:
                    folders.append(f_clean)
        return folders


def add_custom_folder(folder_name):
    if not folder_name:
        return
    folder_name = folder_name.strip()
    if folder_name == "Dead/Issues":
        folder_name = "Dead-Issues"

    with db_lock:
        folders = get_all_folders()
        if folder_name not in folders:
            folders.append(folder_name)
        _atomic_json_dump(FOLDERS_FILE, folders)


def load_accounts_by_folder(folder_name="All"):
    accounts = load_accounts()
    if not folder_name or folder_name == "All":
        return accounts
    target = "Dead-Issues" if folder_name == "Dead/Issues" else folder_name
    return [acc for acc in accounts if str(acc.get("folder", "Main")) == str(target)]


def move_accounts_to_folder(account_ids, target_folder):
    if not target_folder:
        target_folder = "Main"
    if target_folder == "Dead/Issues":
        target_folder = "Dead-Issues"

    with db_lock:
        accounts = load_accounts()
        count = 0
        str_ids = {str(i) for i in account_ids}
        for acc in accounts:
            if str(acc.get("id")) in str_ids:
                acc["folder"] = target_folder
                if target_folder != "Dead-Issues":
                    acc.pop("prev_folder", None)
                count += 1
        save_accounts(accounts)
        return count


def delete_accounts_bulk(account_ids):
    with db_lock:
        accounts = load_accounts()
        remaining = []
        deleted_count = 0
        str_ids = {str(i) for i in account_ids}

        for acc in accounts:
            aid = str(acc.get("id"))
            if aid in str_ids:
                deleted_count += 1
                sess_path = os.path.join(SESSIONS_DIR, aid)
                if os.path.exists(sess_path):
                    try:
                        shutil.rmtree(sess_path, ignore_errors=True)
                    except Exception:
                        pass
            else:
                remaining.append(acc)

        save_accounts(remaining)
        pages = load_pages()
        filtered_pages = [p for p in pages if str(p.get("owner_id")) not in str_ids]
        if len(filtered_pages) != len(pages):
            save_pages(filtered_pages)
        return deleted_count


def update_account_cookies(account_id, cookies_str):
    """লক সহকারে শুধুমাত্র নির্দিষ্ট অ্যাকাউন্টের কুকিজ আপডেট করে"""
    if not cookies_str:
        return
    with db_lock:
        accounts = load_accounts()
        found = False
        for acc in accounts:
            if str(acc.get("id")) == str(account_id):
                acc["cookies"] = cookies_str
                found = True
                break
        if found:
            save_accounts(accounts)


def update_account_status(account_id, new_status, profile_name=None, pages=None):
    with db_lock:
        accounts = load_accounts()
        found = False
        for acc in accounts:
            if str(acc.get("id")) == str(account_id):
                acc["status"] = new_status
                if profile_name and profile_name != "Unknown":
                    acc["name"] = profile_name
                if pages is not None:
                    acc["pages"] = pages
                if new_status in ["Dead", "Checkpoint", "WrongPassword", "LoginRequired"]:
                    cur_f = acc.get("folder", "Main")
                    if cur_f != "Dead-Issues":
                        acc["prev_folder"] = cur_f
                    acc["folder"] = "Dead-Issues"
                elif new_status == "Live" and acc.get("folder") == "Dead-Issues":
                    acc["folder"] = acc.pop("prev_folder", "Main") or "Main"
                found = True
                break
        if found:
            save_accounts(accounts)


def _looks_like_cookie(val):
    s = str(val or "").strip()
    if not s:
        return False
    return (
        ("=" in s and ";" in s)
        or "c_user=" in s
        or "xs=" in s
        or s.startswith("[")
        or s.startswith("{")
    )


def import_accounts_from_text(file_path, target_folder="New IDs"):
    if not os.path.exists(file_path):
        return 0, "ফাইল পাওয়া যায়নি!"

    with db_lock:
        accounts = load_accounts()
        next_num = get_next_profile_number(accounts)
        added_count = 0

        try:
            with open(file_path, "r", encoding="utf-8-sig", errors="ignore") as f:
                for line in f:
                    line = line.strip()
                    if not line or line.startswith("#"):
                        continue

                    uid_str, pass_str, secret_str, cookie_val, proxy_val = "", "", "", "", ""

                    if line.startswith("[") or line.startswith("{"):
                        cookie_val = line
                    else:
                        if "|" in line:
                            parts = [p.strip() for p in line.split("|")]
                        elif "\t" in line:
                            parts = [p.strip() for p in line.split("\t")]
                        elif "," in line and not ("=" in line and ";" in line):
                            parts = [p.strip() for p in line.split(",")]
                        elif ":" in line and "=" not in line:
                            parts = [p.strip() for p in line.split(":", 2)]
                        else:
                            parts = [line]

                        if len(parts) >= 5:
                            uid_str, pass_str, secret_str, cookie_val, proxy_val = (
                                parts[0], parts[1], parts[2], parts[3], parts[4]
                            )
                        elif len(parts) == 4:
                            if _looks_like_cookie(parts[2]):
                                uid_str, pass_str, cookie_val, proxy_val = parts[0], parts[1], parts[2], parts[3]
                            else:
                                uid_str, pass_str, secret_str, cookie_val = parts[0], parts[1], parts[2], parts[3]
                        elif len(parts) == 3:
                            if _looks_like_cookie(parts[2]):
                                uid_str, pass_str, cookie_val = parts[0], parts[1], parts[2]
                            else:
                                uid_str, pass_str, secret_str = parts[0], parts[1], parts[2]
                        elif len(parts) == 2:
                            uid_str, pass_str = parts[0], parts[1]
                        else:
                            cookie_val = line

                    current_profile_num = next_num + added_count
                    unique_id = f"user_{int(time.time() * 1000) % 1000000}_{current_profile_num}"

                    accounts.append(
                        {
                            "id": unique_id,
                            "name": f"Profile-{current_profile_num}",
                            "fb_uid": uid_str,
                            "password": pass_str,
                            "two_factor_secret": secret_str,
                            "cookies": cookie_val,
                            "proxy": proxy_val,
                            "status": "Unchecked",
                            "folder": target_folder,
                            "pages": [],
                        }
                    )
                    added_count += 1

            if added_count > 0:
                save_accounts(accounts)
                return added_count, f"সফলভাবে {added_count}টি অ্যাকাউন্ট '{target_folder}' ফোল্ডারে ইম্পোর্ট করা হয়েছে!"
            return 0, "ফাইল থেকে কোনো বৈধ ডেটা পাওয়া যায়নি।"
        except Exception as e:
            return 0, f"ইম্পোর্ট করার সময় ত্রুটি ঘটেছে: {e}"


# ----------------- পেজ ডাটাবেজ হ্যান্ডলার -----------------

def load_pages():
    ensure_db_files()
    with db_lock:
        try:
            with open(PAGES_FILE, "r", encoding="utf-8") as f:
                pages = json.load(f)
                if not isinstance(pages, list):
                    return []

                cleaned = [
                    p
                    for p in pages
                    if isinstance(p, dict)
                    and str(p.get("page_name", "")).strip().lower() not in GARBAGE_PAGE_NAMES
                ]
                if len(cleaned) != len(pages):
                    _atomic_json_dump(PAGES_FILE, cleaned)
                return cleaned
        except Exception:
            _atomic_json_dump(PAGES_FILE, [])
            return []


def save_pages(pages):
    with db_lock:
        _atomic_json_dump(PAGES_FILE, pages)


def delete_page_by_id(page_id):
    """লকসহকারে পেজ ডিলিট করে এবং ওনার অ্যাকাউন্টের পেজ তালিকা থেকেও মুছে দেয়"""
    with db_lock:
        pages = load_pages()
        target_page = None
        remaining = []
        for p in pages:
            if str(p.get("id")) == str(page_id):
                target_page = p
            else:
                remaining.append(p)
        if target_page is None:
            return False
        save_pages(remaining)
        owner_id = str(target_page.get("owner_id", ""))
        page_name = target_page.get("page_name", "")
        if owner_id and page_name:
            accounts = load_accounts()
            changed = False
            for acc in accounts:
                if str(acc.get("id")) == owner_id and isinstance(acc.get("pages"), list):
                    if page_name in acc["pages"]:
                        acc["pages"] = [pn for pn in acc["pages"] if pn != page_name]
                        changed = True
            if changed:
                save_accounts(accounts)
        return True


def add_or_update_page(page_name, page_id, owner_account_id, category="Media", page_url=""):
    if not page_name or str(page_name).strip().lower() in GARBAGE_PAGE_NAMES:
        return
    with db_lock:
        pages = load_pages()
        str_pid = str(page_id).strip()
        updated_existing = False
        for p in pages:
            if (
                str(p.get("page_id")).strip() == str_pid
                or str(p.get("page_name", "")).strip().lower() == str(page_name).strip().lower()
            ) and str(p.get("owner_id")) == str(owner_account_id):
                p["page_name"] = page_name
                p["category"] = category
                if page_url:
                    p["page_url"] = page_url
                updated_existing = True
                break

        if not updated_existing:
            pages.append(
                {
                    "id": f"page_{len(pages) + 1}_{int(time.time() * 100) % 10000}",
                    "page_name": page_name,
                    "page_id": str_pid,
                    "page_url": page_url,
                    "owner_id": str(owner_account_id),
                    "category": category,
                    "status": "Active",
                }
            )
        save_pages(pages)

        accounts = load_accounts()
        for acc in accounts:
            if str(acc.get("id")) == str(owner_account_id):
                acc_pages = acc.get("pages", [])
                if page_name not in acc_pages:
                    acc_pages.append(page_name)
                    acc["pages"] = acc_pages
                    save_accounts(accounts)
                break


def clean_cache_storage():
    if not os.path.exists(SESSIONS_DIR):
        return 0

    freed_mb = 0
    targets = {"cache", "codecache", "gpucache", "service worker", "storage"}
    try:
        for root, dirs, _ in os.walk(SESSIONS_DIR, topdown=True):
            matched_dirs = [d for d in list(dirs) if d.lower() in targets]
            for d in matched_dirs:
                folder_path = os.path.join(root, d)
                try:
                    size = sum(
                        os.path.getsize(os.path.join(dp, f))
                        for dp, _, fns in os.walk(folder_path)
                        for f in fns
                        if os.path.exists(os.path.join(dp, f))
                    )
                    shutil.rmtree(folder_path, ignore_errors=True)
                    if not os.path.exists(folder_path):
                        freed_mb += size / (1024 * 1024)
                except Exception:
                    pass
                finally:
                    if d in dirs:
                        dirs.remove(d)
    except Exception:
        pass
    return round(freed_mb, 2)