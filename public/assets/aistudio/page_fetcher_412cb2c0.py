import os
import re
import time
from playwright.async_api import async_playwright
import profile_manager
from utils import (
    DEFAULT_USER_AGENT,
    STEALTH_INIT_SCRIPT,
    cleanup_profile_locks,
    format_proxy,
    get_thread_event_loop,
    safely_close_loop,
    seed_context_cookies_if_needed,
)


async def fetch_real_pages_from_profile_async(account_id, cookies_str="", proxy=None, log_callback=None):
    fetched_pages = []
    if log_callback:
        log_callback(f"🌐 [Fetcher] আইডি {account_id} এর জন্য রিয়েল পেজ ফেচ শুরু হচ্ছে...", "info")

    user_data_dir = os.path.abspath(f"./browser_sessions/{account_id}")
    os.makedirs(user_data_dir, exist_ok=True)
    cleanup_profile_locks(user_data_dir)

    proxy_config = format_proxy(proxy)
    context = None

    async with async_playwright() as p:
        try:
            context = await p.chromium.launch_persistent_context(
                user_data_dir=user_data_dir,
                headless=True,
                user_agent=DEFAULT_USER_AGENT,
                args=[
                    "--disable-notifications",
                    "--disable-blink-features=AutomationControlled",
                    "--no-sandbox",
                    "--disable-dev-shm-usage",
                ],
                proxy=proxy_config,
                viewport={"width": 1280, "height": 800},
            )
            await context.add_init_script(STEALTH_INIT_SCRIPT)
            await seed_context_cookies_if_needed(context, account_id, cookies_str)

            page = context.pages[0] if context.pages else await context.new_page()
            await page.goto(
                "https://www.facebook.com/pages/?category=your_pages",
                timeout=35000,
                wait_until="domcontentloaded",
            )
            await page.wait_for_timeout(3500)

            async def _is_login_blocked():
                u = (page.url or "").lower()
                if "login" in u or "checkpoint" in u:
                    return True
                loc = page.locator('input[type="password"], input#pass, input[name="email"]')
                for idx in range(min(await loc.count(), 4)):
                    try:
                        if await loc.nth(idx).is_visible():
                            return True
                    except Exception:
                        continue
                return False

            if await _is_login_blocked():
                if log_callback:
                    log_callback(f"⚠️ আইডি {account_id} লগইন অবস্থায় নেই, পেজ ফেচ স্কিপ করা হলো।", "warning")
                return []

            links = await page.locator("div[role='main'] a[role='link']").all()
            if not links:
                links = await page.locator("a").all()

            seen_names = set()
            seen_urls = set()
            exact_skip = {
                "create", "liked pages", "discover", "pages", "groups", "marketplace",
                "feed", "videos", "reels", "gaming", "saved", "memories", "see more",
                "see less", "messages", "notifications", "menu", "your pages", "home",
                "friends", "meta", "privacy", "terms", "create new page", "invites",
                "meta business suite", "ad center", "insights", "create new account",
                "إنشاء حساب جديد", "sign up", "log in", "forgotten password?", "create a page",
                "switch now", "switch", "promote", "boost post", "create post",
                "view insights", "edit", "manage", "get started", "see all",
                "professional dashboard", "ads manager", "followers", "following",
                "likes", "more", "about", "photos", "mentions", "reviews",
                "switch into", "edit page", "সুইচ করুন", "تبديل الآن",
            }
            bad_href_parts = [
                "/pages/?category=", "/pages/creation", "/help/", "/policies/",
                "/privacy/", "/settings", "/friends", "/groups/", "/marketplace",
                "/watch", "/gaming", "/bookmarks", "/notifications", "/messages",
                "/login", "/r.php", "/reg/", "/recover/", "business.facebook.com",
                "/ad_center", "/insights", "/professional_dashboard", "/promote",
                "/ads", "/boost", "/composer", "/reel/", "/videos", "/photos",
            ]

            for link in links:
                try:
                    raw_text = (await link.inner_text() or "").strip()
                    text = raw_text.splitlines()[0].strip() if raw_text else ""
                    href = (await link.get_attribute("href") or "").strip()
                    text_lower = text.lower()
                    href_lower = href.lower()

                    if not href or href == "#" or any(bh in href_lower for bh in bad_href_parts):
                        continue

                    full_url = (
                        href
                        if href.startswith("http")
                        else (f"https://www.facebook.com{href}" if href.startswith("/") else "")
                    )
                    norm_url = full_url.split("?")[0].rstrip("/").lower() if full_url else ""

                    if (
                        text
                        and 2 <= len(text) < 60
                        and text_lower not in seen_names
                        and (not norm_url or norm_url not in seen_urls)
                        and text_lower not in exact_skip
                    ):
                        if not any(
                            b in text_lower
                            for b in ["create new page", "create new account", "see more", "privacy policy", "switch now"]
                        ):
                            seen_names.add(text_lower)
                            if norm_url:
                                seen_urls.add(norm_url)
                            m_pid = re.search(r"[?&]id=(\d{5,})", full_url)
                            real_pid = m_pid.group(1) if m_pid else f"p_{int(time.time() * 1000) % 100000}_{len(fetched_pages) + 1}"
                            fetched_pages.append(
                                {
                                    "page_name": text,
                                    "page_id": real_pid,
                                    "page_url": full_url,
                                    "owner_id": str(account_id),
                                    "category": "Media",
                                    "status": "Active",
                                }
                            )
                except Exception:
                    continue

            if log_callback and fetched_pages:
                log_callback(f"✅ আইডি {account_id} থেকে {len(fetched_pages)}টি রিয়েল পেজ ফেচ করা হয়েছে।", "success")

        except Exception as e:
            if log_callback:
                log_callback(f"❌ পেজ ফেচিং এরর ({account_id}): {e}", "error")
        finally:
            if context:
                try:
                    await context.close()
                except Exception:
                    pass

    if fetched_pages:
        save_fetched_pages_to_storage(fetched_pages, account_id, log_callback)
    return fetched_pages


def fetch_real_pages_from_profile(account_id, cookies_str="", proxy=None, log_callback=None):
    loop = get_thread_event_loop()
    try:
        return loop.run_until_complete(
            fetch_real_pages_from_profile_async(account_id, cookies_str, proxy, log_callback)
        )
    finally:
        safely_close_loop(loop)


def save_fetched_pages_to_storage(new_pages, account_id, log_callback=None):
    added_count = 0
    with profile_manager.db_lock:
        existing_pages = profile_manager.load_pages()
        existing_keys = {
            str(p.get("page_name", "")).strip().lower()
            for p in existing_pages
            if str(p.get("owner_id")) == str(account_id)
        }
        for fp in new_pages:
            pname_low = str(fp["page_name"]).strip().lower()
            already_exists = pname_low in existing_keys
            profile_manager.add_or_update_page(
                fp["page_name"],
                fp["page_id"],
                account_id,
                fp.get("category", "Media"),
                page_url=fp.get("page_url", ""),
            )
            if not already_exists:
                existing_keys.add(pname_low)
                added_count += 1

    if log_callback and added_count > 0:
        log_callback(f"💾 {added_count}টি নতুন রিয়েল পেজ 'pages_db.json' ফাইলে সেভ করা হয়েছে।", "success")