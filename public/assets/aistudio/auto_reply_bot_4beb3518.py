import os
import re
import json
import time
import asyncio
import threading
from playwright.async_api import async_playwright
import profile_manager
from login_bot import FacebookLoginBot
from utils import (
    cleanup_profile_locks,
    format_proxy,
    DEFAULT_USER_AGENT,
    STEALTH_INIT_SCRIPT,
)

SENT_HISTORY_FILE = "sent_conversations_db.json"
_history_lock = threading.RLock()


class AutoReplyEngine:
    stop_flag = False

    @classmethod
    def stop(cls):
        cls.stop_flag = True

    @staticmethod
    def _extract_thread_id(url):
        if not url:
            return ""
        m = re.search(r"/messages/(?:e2ee/)?t/([^/?#]+)", str(url))
        if m:
            return m.group(1).strip()
        m2 = re.search(r"[?&](?:selected_item_id|thread_id)=([^&#]+)", str(url))
        if m2:
            return m2.group(1).strip()
        return ""

    @staticmethod
    def _extract_numeric_page_id(page_info):
        if not isinstance(page_info, dict):
            return ""
        pid = str(page_info.get("page_id") or "").strip()
        if pid.isdigit() and len(pid) >= 5:
            return pid
        purl = str(page_info.get("page_url") or "")
        m = re.search(r"[?&]id=(\d{5,})", purl)
        if m:
            return m.group(1)
        m2 = re.search(r"facebook\.com/(\d{5,})(?:[/?#]|$)", purl)
        if m2:
            return m2.group(1)
        return ""

    @staticmethod
    def _normalize_url(url):
        if not url:
            return ""
        raw = str(url).strip()
        if "business.facebook.com" in raw.lower():
            tid = AutoReplyEngine._extract_thread_id(raw)
            if tid:
                return f"https://business.facebook.com/latest/inbox/all?selected_item_id={tid}".lower()
        return raw.split("?")[0].split("#")[0].rstrip("/").lower()

    @staticmethod
    def _resolve_page_entry(page_key, pages_by_uid, pages_by_name):
        key_str = str(page_key or "").strip()
        if "::" in key_str and key_str in pages_by_uid:
            return pages_by_uid[key_str]
        if key_str in pages_by_name:
            return pages_by_name[key_str]
        if "::" in key_str:
            _, pname = key_str.split("::", 1)
            return pages_by_name.get(pname, {})
        return {}

    @staticmethod
    def _build_conv_keys(source_type, account_id, page_name, chat_url="", chat_name="", extra_url=""):
        keys = []
        acc_id_str = str(account_id or "").strip()
        if str(source_type) == "page" and page_name:
            pname_low = str(page_name).strip().lower()
            scope = f"page:{acc_id_str}:{pname_low}" if acc_id_str else f"page:{pname_low}"
        else:
            scope = f"profile:{acc_id_str}"

        acc_scope = f"acc:{acc_id_str}"
        for candidate_url in (chat_url, extra_url):
            tid = AutoReplyEngine._extract_thread_id(candidate_url)
            if tid:
                k1 = f"{scope}|thread:{tid}"
                k2 = f"{acc_scope}|thread:{tid}"
                if k1 not in keys:
                    keys.append(k1)
                if k2 not in keys:
                    keys.append(k2)
            norm_u = AutoReplyEngine._normalize_url(candidate_url)
            if norm_u and (
                "/messages/t/" in norm_u
                or "/messages/e2ee/t/" in norm_u
                or "selected_item_id" in str(candidate_url)
            ):
                ku = f"{scope}|url:{norm_u}"
                if ku not in keys:
                    keys.append(ku)

        clean_name = re.sub(r"\s+", " ", str(chat_name or "")).strip().lower()
        if clean_name and not clean_name.startswith("conversation #"):
            kn = f"{scope}|name:{clean_name}"
            if kn not in keys:
                keys.append(kn)
        return keys

    @staticmethod
    def load_sent_history():
        with _history_lock:
            if not os.path.exists(SENT_HISTORY_FILE):
                return {}
            try:
                with open(SENT_HISTORY_FILE, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    return data if isinstance(data, dict) else {}
            except Exception:
                return {}

    @staticmethod
    def _save_sent_history(data):
        with _history_lock:
            tmp_file = f"{SENT_HISTORY_FILE}.tmp"
            try:
                with open(tmp_file, "w", encoding="utf-8") as f:
                    json.dump(data, f, indent=2, ensure_ascii=False)
                os.replace(tmp_file, SENT_HISTORY_FILE)
            except Exception:
                try:
                    with open(SENT_HISTORY_FILE, "w", encoding="utf-8") as f:
                        json.dump(data, f, indent=2, ensure_ascii=False)
                except Exception:
                    pass
                if os.path.exists(tmp_file):
                    try:
                        os.remove(tmp_file)
                    except Exception:
                        pass

    @staticmethod
    def clear_sent_history():
        with _history_lock:
            AutoReplyEngine._save_sent_history({})

    @staticmethod
    def is_conversation_already_sent(source_type, account_id, page_name, chat_url="", chat_name="", extra_url=""):
        keys = AutoReplyEngine._build_conv_keys(
            source_type, account_id, page_name, chat_url=chat_url, chat_name=chat_name, extra_url=extra_url
        )
        if not keys:
            return False
        history = AutoReplyEngine.load_sent_history()
        return any(k in history for k in keys)

    @staticmethod
    def record_sent_conversation(source_type, account_id, page_name, chat_url="", chat_name="", extra_url="", message=""):
        keys = AutoReplyEngine._build_conv_keys(
            source_type, account_id, page_name, chat_url=chat_url, chat_name=chat_name, extra_url=extra_url
        )
        if not keys:
            return
        with _history_lock:
            history = AutoReplyEngine.load_sent_history()
            entry = {
                "chat_name": str(chat_name or ""),
                "chat_url": str(extra_url or chat_url or ""),
                "message_preview": str(message or "")[:120],
                "timestamp": int(time.time()),
            }
            for k in keys:
                history[k] = entry
            AutoReplyEngine._save_sent_history(history)

    @staticmethod
    async def _interruptible_sleep(seconds):
        steps = max(1, int(seconds / 0.2))
        for _ in range(steps):
            if AutoReplyEngine.stop_flag:
                return
            await asyncio.sleep(0.2)

    @staticmethod
    async def _dismiss_messenger_popups(page, log_callback=None):
        """মেসেঞ্জার ও বিজনেস সুইটের PIN / Restore / Not now / ট্যুর পপ-আপ সরিয়ে দেয়"""
        if page.is_closed():
            return

        priority_dismiss_selectors = [
            'div[role="dialog"] button:has-text("Don\'t restore")',
            'div[role="dialog"] div[role="button"]:has-text("Don\'t restore")',
            'div[role="dialog"] button:has-text("Continue without")',
            'div[role="dialog"] div[role="button"]:has-text("Continue without")',
            'div[role="dialog"] button:has-text("Stay on Facebook")',
            'div[role="dialog"] div[role="button"]:has-text("Stay on Facebook")',
            'div[role="dialog"] button:has-text("Skip")',
            'div[role="dialog"] div[role="button"]:has-text("Skip")',
            'div[role="dialog"] button:has-text("Not now")',
            'div[role="dialog"] div[role="button"]:has-text("Not now")',
            'div[role="dialog"] div[role="button"]:has-text("Maybe later")',
            'div[role="dialog"] div[role="button"]:has-text("Restore later")',
            'div[role="dialog"] button:has-text("Got it")',
            'div[role="dialog"] div[role="button"]:has-text("Got it")',
            'div[role="dialog"] div[role="button"]:has-text("তথ্য পুনরুদ্ধার করবেন না")',
            'div[role="dialog"] div[role="button"]:has-text("এড়িয়ে যান")',
            'div[role="dialog"] div[role="button"]:has-text("এখন নয়")',
            'div[role="dialog"] div[role="button"]:has-text("تخطي")',
            'div[role="dialog"] div[role="button"]:has-text("ليس الآن")',
            'div[role="dialog"] div[role="button"]:has-text("عدم الاستعادة")',
            'div[role="dialog"] div[aria-label="Close" i][role="button"]',
            'div[role="dialog"] button[aria-label="Close" i]',
            'div[role="dialog"] div[aria-label="إغلاق"][role="button"]',
            'div[role="dialog"] div[aria-label*="বন্ধ" i][role="button"]',
            'button:has-text("Don\'t restore")',
            'div[role="button"]:has-text("Don\'t restore")',
            'div[role="button"]:has-text("Continue without restoring")',
        ]

        for _ in range(5):
            if AutoReplyEngine.stop_flag or page.is_closed():
                break
            closed_something = False

            for sel in priority_dismiss_selectors:
                try:
                    btns = page.locator(sel)
                    for i in range(await btns.count()):
                        btn = btns.nth(i)
                        if await btn.is_visible():
                            await btn.click(force=True, timeout=2500)
                            closed_something = True
                            await asyncio.sleep(0.5)
                            break
                    if closed_something:
                        break
                except Exception:
                    continue

            if not closed_something:
                try:
                    js_closed = await page.evaluate(
                        """() => {
                            const pinHints = ['pin', 'restore', 'secure storage', 'chat history', 'end-to-end', 'encrypted', 'পিন', 'رمز'];
                            const actionWords = [
                                "don't restore", 'continue without', 'skip', 'not now', 'maybe later',
                                'restore later', 'got it', 'close', 'تخطي', 'ليس الآن', 'إغلاق', 'عدم الاستعادة',
                                'এড়িয়ে যান', 'এখন নয়'
                            ];

                            const dialogs = Array.from(document.querySelectorAll('div[role="dialog"], div[role="alertdialog"]'));
                            for (const dlg of dialogs) {
                                const dRect = dlg.getBoundingClientRect();
                                if (dRect.width < 100 || dRect.height < 80) continue;
                                if (dlg.querySelector('div[role="listbox"], [role="option"]')) continue;

                                const btns = Array.from(dlg.querySelectorAll('div[role="button"], button, a[role="button"]'));
                                for (const b of btns) {
                                    const r = b.getBoundingClientRect();
                                    if (r.width === 0 || r.height === 0) continue;
                                    const lbl = (b.getAttribute('aria-label') || '').toLowerCase();
                                    const txt = (b.innerText || '').trim().toLowerCase();
                                    if (actionWords.some(w => txt === w || txt.includes(w) || lbl === w || lbl.includes('close') || lbl.includes('إغلاق') || lbl.includes('বন্ধ'))) {
                                        b.click();
                                        return true;
                                    }
                                }
                                for (const b of btns) {
                                    const r = b.getBoundingClientRect();
                                    if (
                                        r.width > 12 && r.width <= 58 &&
                                        r.height > 12 && r.height <= 58 &&
                                        r.top >= dRect.top - 5 && r.top <= dRect.top + 95 &&
                                        b.querySelector('svg')
                                    ) {
                                        b.click();
                                        return true;
                                    }
                                }
                            }

                            const bodyTxt = (document.body.innerText || '').toLowerCase();
                            if (pinHints.some(h => bodyTxt.includes(h))) {
                                const allBtns = Array.from(document.querySelectorAll('div[role="button"], button'));
                                for (const b of allBtns) {
                                    const r = b.getBoundingClientRect();
                                    if (r.width === 0 || r.height === 0 || r.top < 50) continue;
                                    const lbl = (b.getAttribute('aria-label') || '').toLowerCase();
                                    const txt = (b.innerText || '').trim().toLowerCase();
                                    if (
                                        txt.includes("don't restore") || txt.includes('continue without') ||
                                        txt === 'skip' || txt === 'not now' ||
                                        lbl.includes('close') || lbl.includes('إغلاق') || lbl.includes('বন্ধ')
                                    ) {
                                        b.click();
                                        return true;
                                    }
                                }
                            }
                            return false;
                        }"""
                    )
                    if js_closed:
                        closed_something = True
                        await asyncio.sleep(0.6)
                except Exception:
                    pass

            if not closed_something:
                try:
                    has_big_dialog = await page.evaluate(
                        """() => {
                            const dlgs = Array.from(document.querySelectorAll('div[role="dialog"]'));
                            return dlgs.some(d => {
                                if (d.querySelector('div[role="listbox"], [role="option"], input[type="search"]')) return false;
                                const r = d.getBoundingClientRect();
                                return r.width > 240 && r.height > 160;
                            });
                        }"""
                    )
                    if has_big_dialog:
                        await page.keyboard.press("Escape")
                        closed_something = True
                        await asyncio.sleep(0.5)
                except Exception:
                    pass

            if not closed_something:
                break

    @staticmethod
    async def _confirm_switch_dialog(page):
        for conf_sel in [
            'div[role="dialog"] div[role="button"]:has-text("Switch")',
            'div[role="dialog"] button:has-text("Switch")',
            'div[role="dialog"] div[aria-label="Switch" i]',
            'div[role="dialog"] div[role="button"]:has-text("সুইচ")',
            'div[role="dialog"] div[role="button"]:has-text("تبديل")',
        ]:
            try:
                confirm_btn = page.locator(conf_sel).first
                if await confirm_btn.count() > 0 and await confirm_btn.is_visible():
                    await confirm_btn.click(force=True, timeout=4000)
                    await asyncio.sleep(2.8)
                    return True
            except Exception:
                continue
        return False

    @staticmethod
    async def _get_i_user_cookie(context):
        try:
            for c in await context.cookies():
                if c.get("name") == "i_user" and c.get("value"):
                    return str(c.get("value")).strip()
        except Exception:
            pass
        return ""

    @staticmethod
    async def _switch_to_page_identity(page, context, page_info, log_callback=None):
        """টার্গেট পেজে সুইচ নিশ্চিত করে (ভুল পেজ বা পুরোনো i_user গ্রহণ করে না)"""
        page_name = (page_info.get("page_name") or "").strip()
        known_pid = AutoReplyEngine._extract_numeric_page_id(page_info)
        raw_page_url = (page_info.get("page_url") or "").strip()
        if raw_page_url and "business.facebook.com" in raw_page_url.lower():
            raw_page_url = ""
        target_url = raw_page_url or "https://www.facebook.com/pages/?category=your_pages"

        current_i_user = await AutoReplyEngine._get_i_user_cookie(context)
        if known_pid and current_i_user == known_pid:
            if log_callback:
                log_callback(f"✅ পেজ [{page_name}] ইতিমধ্যেই সক্রিয় (ID: {known_pid})।", "info")
            return True

        if log_callback:
            log_callback(f"🔄 পেজে সুইচ করা হচ্ছে: {page_name}...", "info")

        await page.goto(target_url, timeout=35000, wait_until="domcontentloaded")
        await asyncio.sleep(2.5)
        await AutoReplyEngine._dismiss_messenger_popups(page, log_callback)

        if not raw_page_url and page_name:
            for link_loc in [
                page.get_by_role("link", name=page_name).first,
                page.get_by_text(page_name, exact=True).first,
            ]:
                try:
                    if await link_loc.count() > 0 and await link_loc.is_visible():
                        await link_loc.click(timeout=4000)
                        await asyncio.sleep(2.5)
                        await AutoReplyEngine._dismiss_messenger_popups(page, log_callback)
                        break
                except Exception:
                    continue

        switched = False
        for sw_sel in [
            'div[aria-label="Switch Now" i]',
            'div[aria-label="Switch" i][role="button"]',
            'div[aria-label*="Switch into" i][role="button"]',
            'button:has-text("Switch Now")',
            'div[role="button"]:has-text("Switch Now")',
            'div[role="button"]:has-text("Use Page")',
            'div[role="button"]:has-text("تبديل الآن")',
            'div[role="button"]:has-text("التبديل")',
            'div[role="button"]:has-text("সুইচ করুন")',
            'div[role="button"]:has-text("এখনই সুইচ করুন")',
            'div[role="button"]:has-text("পেইজে সুইচ")',
        ]:
            try:
                sw_btn = page.locator(sw_sel).first
                if await sw_btn.count() > 0 and await sw_btn.is_visible():
                    await sw_btn.click(force=True, timeout=4000)
                    await asyncio.sleep(2.5)
                    await AutoReplyEngine._confirm_switch_dialog(page)
                    switched = True
                    break
            except Exception:
                continue

        if not switched and page_name:
            try:
                for menu_sel in [
                    'div[aria-label="Your profile" i][role="button"]',
                    'div[aria-label*="Your profile" i]',
                    'svg[aria-label="Your profile" i]',
                    'div[aria-label="Account" i][role="button"]',
                    'div[aria-label*="আপনার প্রোফাইল" i]',
                    'div[aria-label*="ملفك الشخصي" i]',
                ]:
                    menu_btn = page.locator(menu_sel).first
                    if await menu_btn.count() > 0 and await menu_btn.is_visible():
                        await menu_btn.click(force=True, timeout=3000)
                        await asyncio.sleep(1.5)
                        dialog_scope = page.locator('div[role="dialog"], div[role="menu"]')

                        page_opt = dialog_scope.get_by_text(page_name, exact=True).first
                        if await page_opt.count() == 0 or not await page_opt.is_visible():
                            for all_prof_sel in [
                                'div[role="button"]:has-text("See all profiles")',
                                'span:has-text("See all profiles")',
                                'span:has-text("সব প্রোফাইল দেখুন")',
                                'span:has-text("সবগুলো প্রোফাইল দেখুন")',
                                'span:has-text("عرض كل الملفات")',
                            ]:
                                ap_btn = dialog_scope.locator(all_prof_sel).first
                                if await ap_btn.count() > 0 and await ap_btn.is_visible():
                                    await ap_btn.click(force=True, timeout=3000)
                                    await asyncio.sleep(1.5)
                                    break
                            page_opt = dialog_scope.get_by_text(page_name, exact=True).first
                            if await page_opt.count() == 0 or not await page_opt.is_visible():
                                page_opt = dialog_scope.get_by_text(page_name, exact=False).first

                        if await page_opt.count() > 0 and await page_opt.is_visible():
                            await page_opt.click(force=True, timeout=4000)
                            await asyncio.sleep(2.5)
                            await AutoReplyEngine._confirm_switch_dialog(page)
                            switched = True
                        else:
                            await page.keyboard.press("Escape")
                        break
            except Exception:
                pass

        new_i_user = await AutoReplyEngine._get_i_user_cookie(context)
        if known_pid and new_i_user == known_pid:
            switched = True
        elif not switched and new_i_user and not known_pid:
            try:
                body_head = (await page.locator("h1").first.inner_text() or "").strip().lower()
                if page_name and page_name.lower() in body_head:
                    switched = True
            except Exception:
                pass

        if switched:
            await asyncio.sleep(2.0)
            if new_i_user and page_info.get("owner_id") and page_name and not known_pid:
                profile_manager.add_or_update_page(
                    page_name,
                    new_i_user,
                    page_info.get("owner_id"),
                    page_info.get("category", "Media"),
                    page_url=raw_page_url or page.url,
                )
                page_info["page_id"] = new_i_user
            if log_callback:
                log_callback(f"✅ পেজ [{page_name}] সুইচ হয়েছে, ইনবক্স লোড হচ্ছে...", "info")
            return True

        if log_callback:
            log_callback(f"❌ পেজ [{page_name}] এ সুইচ করা যায়নি — স্কিপ করা হলো।", "error")
        return False

    @staticmethod
    async def _switch_back_to_personal_if_needed(page, context, acc, log_callback=None):
        """আগে পেজ সুইচ করা থাকলে প্রোফাইল ইনবক্সের আগে মূল পার্সোনাল প্রোফাইলে ফিরে যায়"""
        try:
            if not await AutoReplyEngine._get_i_user_cookie(context):
                return
            await page.goto("https://www.facebook.com/", timeout=30000, wait_until="domcontentloaded")
            await asyncio.sleep(2.0)
            acc_name = (acc.get("name") or "").strip()
            for menu_sel in [
                'div[aria-label="Your profile" i][role="button"]',
                'div[aria-label*="Your profile" i]',
                'div[aria-label="Account" i][role="button"]',
                'div[aria-label*="আপনার প্রোফাইল" i]',
                'div[aria-label*="ملفك الشخصي" i]',
            ]:
                menu_btn = page.locator(menu_sel).first
                if await menu_btn.count() > 0 and await menu_btn.is_visible():
                    await menu_btn.click(force=True, timeout=3000)
                    await asyncio.sleep(1.5)
                    dialog_scope = page.locator('div[role="dialog"], div[role="menu"]')
                    sw_locators = [
                        dialog_scope.locator('div[aria-label*="Switch to" i]').first,
                        dialog_scope.locator('div[aria-label*="সুইচ" i]').first,
                        dialog_scope.locator('div[aria-label*="تبديل" i]').first,
                        dialog_scope.locator('div[role="button"]:has-text("Switch")').first,
                    ]
                    if acc_name:
                        sw_locators.append(dialog_scope.get_by_text(acc_name, exact=True).first)
                    for sb in sw_locators:
                        if await sb.count() > 0 and await sb.is_visible():
                            await sb.click(force=True, timeout=3000)
                            await asyncio.sleep(2.5)
                            await AutoReplyEngine._confirm_switch_dialog(page)
                            break
                    else:
                        await page.keyboard.press("Escape")
                    break

            # যদি এখনো i_user থেকে থাকে তবে ক্লিয়ার করে পার্সোনাল প্রোফাইল সক্রিয় করা
            if await AutoReplyEngine._get_i_user_cookie(context):
                cookies = await context.cookies()
                kept = [c for c in cookies if c.get("name") != "i_user"]
                await context.clear_cookies()
                if kept:
                    await context.add_cookies(kept)
                await page.goto("https://www.facebook.com/", timeout=30000, wait_until="domcontentloaded")
                await asyncio.sleep(2.0)
        except Exception:
            pass

    @staticmethod
    async def _open_inbox_for_unit(page, context, acc, page_info=None, log_callback=None):
        """অ্যাকাউন্ট লগইন নিশ্চিত করে প্রোফাইল Messenger অথবা পেজের Messenger / Business Suite Inbox ওপেন করে"""
        login_helper = FacebookLoginBot()
        aid = str(acc.get("id", ""))
        label = page_info.get("page_name") if page_info else (acc.get("name") or aid)

        ok, state = await login_helper.ensure_authenticated(page, context, acc, log_callback=log_callback)
        if not ok:
            if log_callback:
                log_callback(f"❌ [{label}] লগইন ব্যর্থ ({state})!", "error")
            return False

        if AutoReplyEngine.stop_flag or page.is_closed():
            return False

        known_pid = ""
        if page_info:
            switched_ok = await AutoReplyEngine._switch_to_page_identity(page, context, page_info, log_callback)
            if not switched_ok:
                return False
            known_pid = AutoReplyEngine._extract_numeric_page_id(page_info) or await AutoReplyEngine._get_i_user_cookie(context)
        else:
            await AutoReplyEngine._switch_back_to_personal_if_needed(page, context, acc, log_callback)

        if AutoReplyEngine.stop_flag or page.is_closed():
            return False

        await page.goto("https://www.facebook.com/messages/t/", timeout=40000, wait_until="domcontentloaded")
        await asyncio.sleep(3.2)
        await AutoReplyEngine._dismiss_messenger_popups(page, log_callback)

        cur_url = (page.url or "").lower()

        # পার্সোনাল প্রোফাইলের জন্য ভুল করে বিজনেস সুইটে গেলে Messenger-এ ফেরা
        if not page_info and "business.facebook.com" in cur_url:
            await page.goto("https://www.facebook.com/messages/t/", timeout=40000, wait_until="domcontentloaded")
            await asyncio.sleep(3.0)
            await AutoReplyEngine._dismiss_messenger_popups(page, log_callback)
            cur_url = (page.url or "").lower()

        # পেজের ক্ষেত্রে Business Suite Inbox এ রিডাইরেক্ট করলে সেটাই ব্যবহারযোগ্য (দরকার হলে Messenger ট্যাবে থাকা)
        chat_sel = (
            'div[role="row"] a[role="link"], a[href*="/messages/t/"], a[href*="/messages/e2ee/t/"], '
            'div[role="gridcell"] a, div[role="row"], div[role="listbox"] div[role="option"], '
            'div[role="list"] div[role="listitem"]'
        )
        try:
            await page.wait_for_selector(chat_sel, timeout=7000)
        except Exception:
            pass

        if page_info and ("business.facebook.com" in cur_url or await page.locator('a[href*="/messages/t/"]').count() == 0):
            if "business.facebook.com" not in cur_url:
                bs_url = (
                    f"https://business.facebook.com/latest/inbox/all?asset_id={known_pid}"
                    if known_pid
                    else "https://business.facebook.com/latest/inbox/all"
                )
                await page.goto(bs_url, timeout=40000, wait_until="domcontentloaded")
                await asyncio.sleep(3.5)
                await AutoReplyEngine._dismiss_messenger_popups(page, log_callback)
            elif known_pid and "asset_id=" not in cur_url:
                await page.goto(
                    f"https://business.facebook.com/latest/inbox/all?asset_id={known_pid}",
                    timeout=40000,
                    wait_until="domcontentloaded",
                )
                await asyncio.sleep(3.0)
                await AutoReplyEngine._dismiss_messenger_popups(page, log_callback)

            # Business Suite Inbox এ Messenger সাব-ট্যাবে ক্লিক করা (যদি থাকে)
            for tab_sel in [
                'div[role="tab"]:has-text("Messenger")',
                'a[role="tab"]:has-text("Messenger")',
                'span:has-text("Messenger")',
            ]:
                try:
                    tbtn = page.locator(tab_sel).first
                    if await tbtn.count() > 0 and await tbtn.is_visible():
                        box = await tbtn.bounding_box()
                        if box and box["y"] < 220:
                            await tbtn.click(force=True, timeout=2500)
                            await asyncio.sleep(2.0)
                            break
                except Exception:
                    continue

        return True

    @staticmethod
    async def _scroll_chat_list_step(page):
        """Messenger এবং Business Suite Inbox উভয় সাইডবার স্ক্রল করে"""
        try:
            await page.evaluate(
                """() => {
                    const row = document.querySelector(
                        'div[role="row"], a[href*="/messages/t/"], a[href*="/messages/e2ee/t/"], ' +
                        'div[role="listbox"] div[role="option"], div[role="list"] div[role="listitem"]'
                    );
                    if (row) {
                        let parent = row.parentElement;
                        while (parent) {
                            const style = window.getComputedStyle(parent);
                            if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && parent.scrollHeight > parent.clientHeight + 20) {
                                parent.scrollTop += 650;
                                return true;
                            }
                            parent = parent.parentElement;
                        }
                    }
                    // Fallback: বাম দিকের স্ক্রলেবল লিস্ট কন্টেইনার খুঁজে স্ক্রল করা
                    const allDivs = Array.from(document.querySelectorAll('div'));
                    for (const d of allDivs) {
                        const r = d.getBoundingClientRect();
                        if (r.left < 460 && r.width > 180 && r.width < 560 && r.height > 240) {
                            const st = window.getComputedStyle(d);
                            if ((st.overflowY === 'auto' || st.overflowY === 'scroll') && d.scrollHeight > d.clientHeight + 40) {
                                d.scrollTop += 650;
                                return true;
                            }
                        }
                    }
                    window.scrollBy(0, 500);
                    return false;
                }"""
            )
        except Exception:
            pass

    @staticmethod
    async def _scrape_inbox_chats(page, limit_int=250):
        """Messenger (Regular + E2EE) ও Meta Business Suite Inbox থেকে সব কনভার্সেশন স্ক্রল করে সংগ্রহ করে"""
        await AutoReplyEngine._dismiss_messenger_popups(page)
        try:
            await page.wait_for_selector(
                'div[role="row"], a[href*="/messages/t/"], a[href*="/messages/e2ee/t/"], '
                'div[role="gridcell"] a, div[role="listbox"] div[role="option"], div[role="list"] div[role="listitem"]',
                timeout=10000,
            )
        except Exception:
            pass

        collected_map = {}
        ordered_chats = []
        stagnant_rounds = 0
        is_business = "business.facebook.com" in (page.url or "").lower()

        for _ in range(40):
            if AutoReplyEngine.stop_flag or page.is_closed():
                break
            await AutoReplyEngine._dismiss_messenger_popups(page)

            batch = await page.evaluate(
                """({ isBusiness }) => {
                    const results = [];
                    const seenElements = new Set();
                    const origin = window.location.origin;
                    const pageUrl = window.location.href;

                    const junkLine = (s) => {
                        const t = (s || '').trim();
                        const low = t.toLowerCase();
                        if (!t || t.length < 2) return true;
                        if (/^\\d+[smhdwy]$/.test(low)) return true;
                        if (/^\\d{1,2}:\\d{2}(\\s*(am|pm))?$/.test(low)) return true;
                        if (['active now', 'unread', 'read', 'you:', 'সক্রিয়', 'نشط الآن', 'messenger', 'instagram'].includes(low)) return true;
                        return false;
                    };

                    let items = Array.from(document.querySelectorAll(
                        'div[role="row"] a[role="link"], a[href*="/messages/t/"], a[href*="/messages/e2ee/t/"], div[role="gridcell"] a'
                    ));

                    // E2EE বা রো-ভিত্তিক চ্যাট যেখানে সরাসরি <a> নেই
                    if (items.length === 0) {
                        items = Array.from(document.querySelectorAll(
                            'div[role="grid"] div[role="row"], div[role="listbox"] div[role="option"], div[role="list"] div[role="listitem"]'
                        ));
                    }

                    // Business Suite Inbox বাম কলাম আইটেম স্ক্যান ফলব্যাক
                    if (items.length === 0 || isBusiness) {
                        const extraRows = Array.from(document.querySelectorAll(
                            'a[href*="selected_item_id"], div[role="row"], div[role="listitem"], div[role="option"], div[data-testid*="thread" i]'
                        ));
                        const seenSet = new Set(items);
                        for (const er of extraRows) {
                            if (!seenSet.has(er)) items.push(er);
                        }
                    }

                    for (let i = 0; i < items.length; i++) {
                        const el = items[i];
                        const rect = el.getBoundingClientRect();
                        if (rect.width < 80 || rect.height < 28 || rect.width > 560) continue;

                        if (!isBusiness) {
                            if (
                                el.closest('div[role="main"]') &&
                                !el.closest('div[role="grid"]') &&
                                !el.closest('div[role="listbox"]') &&
                                !el.closest('div[role="list"]')
                            ) {
                                continue;
                            }
                        } else {
                            // Business Suite-এ কনভার্সেশন লিস্ট বাম দিকে থাকে (লম্বা চ্যাট উইন্ডো বাদ)
                            if (rect.left > 520 || rect.top < 70) continue;
                        }

                        const a = el.tagName === 'A' ? el : (el.querySelector('a[href]') || el);
                        const href = (a.getAttribute && a.getAttribute('href')) || '';
                        const cleanPath = href.split('?')[0].split('#')[0].replace(/\\/+$/, '');
                        if (
                            href.includes('/messages/new') ||
                            /\\/messages\\/(?:e2ee\\/)?(?:t\\/)?$/.test(cleanPath)
                        ) continue;

                        const row = el.closest('div[role="row"]') || el.closest('div[role="listitem"]') || el.closest('div[role="option"]') || el;
                        if (seenElements.has(row)) continue;
                        seenElements.add(row);

                        let avatar = '';
                        const img = row.querySelector('img[src]');
                        if (img && img.getAttribute('src')) {
                            avatar = img.getAttribute('src');
                        } else {
                            const svgImg = row.querySelector('svg image');
                            if (svgImg) {
                                avatar = svgImg.getAttribute('xlink:href') || svgImg.getAttribute('href') || '';
                            }
                        }

                        const rawText = (el.innerText || row.innerText || '');
                        const lines = rawText.split('\\n').map(s => s.trim()).filter(s => !junkLine(s));
                        if (lines.length === 0) continue;
                        const chatName = lines[0].slice(0, 60);

                        let fullHref = '';
                        if (href.startsWith('http')) {
                            fullHref = href;
                        } else if (href.startsWith('/')) {
                            fullHref = origin + href;
                        } else if (href.startsWith('?')) {
                            fullHref = pageUrl.split('?')[0] + href;
                        }

                        const cleanHref = (fullHref && !fullHref.includes('selected_item_id'))
                            ? fullHref.split('?')[0].split('#')[0].replace(/\\/+$/, '')
                            : fullHref;

                        results.push({
                            chat_name: chatName,
                            chat_url: cleanHref || fullHref,
                            avatar_url: avatar
                        });
                    }
                    return results;
                }""",
                {"isBusiness": is_business},
            )

            prev_count = len(ordered_chats)
            for item in (batch or []):
                tid = AutoReplyEngine._extract_thread_id(item.get("chat_url", ""))
                norm_u = AutoReplyEngine._normalize_url(item.get("chat_url", ""))
                clean_name = re.sub(r"\s+", " ", str(item.get("chat_name", ""))).strip().lower()
                if not clean_name:
                    continue
                key = f"t:{tid}" if tid else (f"u:{norm_u}" if norm_u else f"n:{clean_name}")
                if key in collected_map:
                    continue
                item["thread_id"] = tid
                item["row_index"] = len(ordered_chats)
                collected_map[key] = item
                ordered_chats.append(item)
                if len(ordered_chats) >= limit_int:
                    return ordered_chats

            if len(ordered_chats) == prev_count:
                stagnant_rounds += 1
                if stagnant_rounds >= 4:
                    break
            else:
                stagnant_rounds = 0

            await AutoReplyEngine._scroll_chat_list_step(page)
            await asyncio.sleep(1.1)

        return ordered_chats

    @staticmethod
    async def fetch_conversations_async(
        selected_ids,
        selected_pages,
        limit=None,
        max_threads=2,
        bg_mode=True,
        log_callback=None,
    ):
        """সিলেক্টেড সব আইডি ও পেজ থেকে সরাসরি সব কনভার্সেশন মাল্টি-থ্রেডে লোড করে"""
        AutoReplyEngine.stop_flag = False
        try:
            limit_int = max(1, int(limit)) if limit not in (None, "", 0, "0") else 250
        except (ValueError, TypeError):
            limit_int = 250

        try:
            threads_int = max(1, int(max_threads))
        except (ValueError, TypeError):
            threads_int = 2

        accounts_map = {str(a.get("id")): a for a in profile_manager.load_accounts()}
        all_pages = profile_manager.load_pages()
        pages_by_uid = {f"{p.get('owner_id')}::{p.get('page_name')}": p for p in all_pages if p.get("page_name")}
        pages_by_name = {str(p.get("page_name")): p for p in all_pages if p.get("page_name")}

        # একই অ্যাকাউন্ট (owner_id) এর প্রোফাইল ও সব পেজ একই ব্রাউজার কনটেক্সটে সিরিয়ালি,
        # আর একাধিক অ্যাকাউন্ট একসাথে max_threads সংখ্যক থ্রেডে প্যারালালে রান হবে
        work_by_account = {}
        for aid in (selected_ids or []):
            said = str(aid)
            if said in accounts_map:
                work_by_account.setdefault(said, {"acc": accounts_map[said], "profile": False, "pages": []})
                work_by_account[said]["profile"] = True

        for page_key in (selected_pages or []):
            p_info = AutoReplyEngine._resolve_page_entry(page_key, pages_by_uid, pages_by_name)
            owner_id = str(p_info.get("owner_id", ""))
            if not owner_id or owner_id not in accounts_map:
                continue
            work_by_account.setdefault(owner_id, {"acc": accounts_map[owner_id], "profile": False, "pages": []})
            work_by_account[owner_id]["pages"].append(p_info)

        collected = []
        seen_global = set()
        state_lock = asyncio.Lock()
        semaphore = asyncio.Semaphore(threads_int)

        async def _worker(aid, bundle):
            if AutoReplyEngine.stop_flag:
                return
            async with semaphore:
                if AutoReplyEngine.stop_flag:
                    return
                acc = bundle["acc"]
                acc_name = acc.get("name") or aid
                user_data_dir = os.path.abspath(f"./browser_sessions/{aid}")
                os.makedirs(user_data_dir, exist_ok=True)
                cleanup_profile_locks(user_data_dir)
                proxy_cfg = format_proxy(acc.get("proxy"))

                if log_callback:
                    log_callback(f"🔍 [{acc_name}] কনভার্সেশন লোড শুরু (সর্বোচ্চ {limit_int}টি/ইউনিট)...", "info")

                async with async_playwright() as p:
                    context = None
                    try:
                        context = await p.chromium.launch_persistent_context(
                            user_data_dir=user_data_dir,
                            headless=bool(bg_mode),
                            proxy=proxy_cfg,
                            user_agent=DEFAULT_USER_AGENT,
                            viewport={"width": 1280, "height": 760},
                            args=[
                                "--disable-notifications",
                                "--disable-blink-features=AutomationControlled",
                                "--disable-infobars",
                                "--no-sandbox",
                                "--disable-dev-shm-usage",
                            ],
                        )
                        await context.add_init_script(STEALTH_INIT_SCRIPT)
                        page = context.pages[0] if context.pages else await context.new_page()

                        # ১. ব্যক্তিগত প্রোফাইল ইনবক্স লোড
                        if bundle["profile"] and not AutoReplyEngine.stop_flag:
                            ready = await AutoReplyEngine._open_inbox_for_unit(page, context, acc, None, log_callback)
                            if ready and not AutoReplyEngine.stop_flag:
                                chats = await AutoReplyEngine._scrape_inbox_chats(page, limit_int)
                                added_here = 0
                                async with state_lock:
                                    for idx, c in enumerate(chats):
                                        tid = c.get("thread_id") or AutoReplyEngine._extract_thread_id(c.get("chat_url", ""))
                                        dedup_key = f"profile:{aid}:{tid or AutoReplyEngine._normalize_url(c.get('chat_url')) or c['chat_name'].lower()}"
                                        if dedup_key in seen_global:
                                            continue
                                        seen_global.add(dedup_key)
                                        already_sent = AutoReplyEngine.is_conversation_already_sent(
                                            "profile", aid, "", chat_url=c.get("chat_url", ""), chat_name=c.get("chat_name", "")
                                        )
                                        collected.append(
                                            {
                                                "uid_key": f"profile:{aid}:{idx}:{tid or idx}",
                                                "source_type": "profile",
                                                "account_id": aid,
                                                "account_name": acc_name,
                                                "page_name": "",
                                                "page_url": "",
                                                "chat_name": c["chat_name"],
                                                "chat_url": c["chat_url"],
                                                "thread_id": tid,
                                                "avatar_url": c["avatar_url"],
                                                "row_index": c["row_index"],
                                                "already_sent": already_sent,
                                            }
                                        )
                                        added_here += 1
                                if log_callback:
                                    log_callback(f"✅ [ID: {acc_name}] {added_here}টি কনভার্সেশন লোড হয়েছে।", "success")

                        # ২. এই আইডির অধীনস্থ সিলেক্টেড পেজগুলোর ইনবক্স লোড
                        for p_info in bundle["pages"]:
                            if AutoReplyEngine.stop_flag or page.is_closed():
                                break
                            page_name = str(p_info.get("page_name") or "")
                            if not page_name:
                                continue
                            ready = await AutoReplyEngine._open_inbox_for_unit(page, context, acc, p_info, log_callback)
                            if ready and not AutoReplyEngine.stop_flag:
                                chats = await AutoReplyEngine._scrape_inbox_chats(page, limit_int)
                                added_here = 0
                                async with state_lock:
                                    for idx, c in enumerate(chats):
                                        tid = c.get("thread_id") or AutoReplyEngine._extract_thread_id(c.get("chat_url", ""))
                                        dedup_key = f"page:{aid}:{page_name}:{tid or AutoReplyEngine._normalize_url(c.get('chat_url')) or c['chat_name'].lower()}"
                                        if dedup_key in seen_global:
                                            continue
                                        seen_global.add(dedup_key)
                                        already_sent = AutoReplyEngine.is_conversation_already_sent(
                                            "page", aid, page_name, chat_url=c.get("chat_url", ""), chat_name=c.get("chat_name", "")
                                        )
                                        collected.append(
                                            {
                                                "uid_key": f"page:{aid}:{page_name}:{idx}:{tid or idx}",
                                                "source_type": "page",
                                                "account_id": aid,
                                                "account_name": acc_name,
                                                "page_name": page_name,
                                                "page_url": p_info.get("page_url", ""),
                                                "chat_name": c["chat_name"],
                                                "chat_url": c["chat_url"],
                                                "thread_id": tid,
                                                "avatar_url": c["avatar_url"],
                                                "row_index": c["row_index"],
                                                "already_sent": already_sent,
                                            }
                                        )
                                        added_here += 1
                                if log_callback:
                                    log_callback(f"✅ [Page: {page_name}] {added_here}টি কনভার্সেশন লোড হয়েছে।", "success")

                    except Exception as e:
                        if log_callback:
                            log_callback(f"❌ [{acc_name}] চ্যাট লোড ত্রুটি: {e}", "error")
                    finally:
                        if context:
                            try:
                                await context.close()
                            except Exception:
                                pass

        await asyncio.gather(*[_worker(aid, b) for aid, b in work_by_account.items()])
        return collected

    @staticmethod
    async def _is_message_already_in_chat(page, message):
        """ওপেন থাকা কনভার্সেশনের মেসেজ প্যানে একই দীর্ঘ মেসেজ আগেই পাঠানো আছে কিনা যাচাই করে"""
        norm_msg = re.sub(r"\s+", " ", str(message or "")).strip().lower()
        if len(norm_msg) < 18:
            return False
        try:
            return await page.evaluate(
                """(target) => {
                    const mainPane = document.querySelector('div[role="main"]') || document.body;
                    if (!mainPane) return false;
                    const nodes = mainPane.querySelectorAll('div[role="row"], div[dir="auto"]');
                    for (const el of nodes) {
                        if (el.closest('[contenteditable="true"]') || el.closest('textarea')) continue;
                        const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim().toLowerCase();
                        if (txt && txt.includes(target)) {
                            return true;
                        }
                    }
                    return false;
                }""",
                norm_msg,
            )
        except Exception:
            return False

    @staticmethod
    async def _find_and_send_message(page, message):
        """Messenger ও Meta Business Suite Inbox উভয় লেআউটে নিরাপদে মেসেজ পাঠায়"""
        await AutoReplyEngine._dismiss_messenger_popups(page)

        msg_selectors = [
            'div[aria-label="Message" i][contenteditable="true"]',
            'div[aria-label*="Aa" i][contenteditable="true"]',
            'div[aria-label*="মেসেজ" i][contenteditable="true"]',
            'div[aria-label*="رسالة" i][contenteditable="true"]',
            'div[data-lexical-editor="true"][contenteditable="true"]',
            'div[role="main"] div[role="textbox"][contenteditable="true"]',
            'div[role="textbox"][contenteditable="true"]',
            'textarea[placeholder*="Reply" i]',
            'textarea[placeholder*="Write a message" i]',
            'textarea[placeholder*="message" i]',
            'textarea',
        ]

        async def _locate_box():
            for sel in msg_selectors:
                try:
                    els = await page.query_selector_all(sel)
                    for el in reversed(els):
                        if el and await el.is_visible():
                            aria = ((await el.get_attribute("aria-label")) or "").lower()
                            ph = ((await el.get_attribute("placeholder")) or "").lower()
                            if any(sk in aria or sk in ph for sk in ("search", "খুঁজুন", "بحث", "note", "comment")):
                                continue
                            box = await el.bounding_box()
                            if box and box["y"] > 100 and box["width"] > 40:
                                return el
                except Exception:
                    continue
            return None

        msg_box = None
        for _ in range(4):
            msg_box = await _locate_box()
            if msg_box:
                break
            await AutoReplyEngine._dismiss_messenger_popups(page)
            await asyncio.sleep(0.8)
        if not msg_box:
            return False

        for attempt in range(3):
            try:
                await AutoReplyEngine._dismiss_messenger_popups(page)
                await msg_box.scroll_into_view_if_needed()
                await msg_box.click(timeout=4000)
                break
            except Exception:
                await AutoReplyEngine._dismiss_messenger_popups(page)
                await asyncio.sleep(0.7)
                msg_box = await _locate_box()
                if not msg_box or attempt == 2:
                    return False

        await asyncio.sleep(0.35)
        lines = str(message).split("\n")
        for idx, line in enumerate(lines):
            if line:
                try:
                    await page.keyboard.insert_text(line)
                except Exception:
                    await page.keyboard.type(line, delay=15)
            if idx < len(lines) - 1:
                await page.keyboard.press("Shift+Enter")
                await asyncio.sleep(0.1)
        await asyncio.sleep(0.4)
        await page.keyboard.press("Enter")

        norm_msg = re.sub(r"\s+", " ", str(message or "")).strip().lower()
        sample_chunk = norm_msg[:12]
        placeholders = {"", "aa", "message", "reply", "মেসেজ", "رسالة"}
        still_unsent = False
        for _ in range(4):
            await asyncio.sleep(0.5)
            try:
                tag_name = await msg_box.evaluate("el => el.tagName.toLowerCase()")
                raw_rem = await msg_box.input_value() if tag_name == "textarea" else await msg_box.inner_text()
                norm_rem = re.sub(r"[\s\u200b\ufeff]+", " ", str(raw_rem or "")).strip().lower()
                if not norm_rem or norm_rem in placeholders:
                    still_unsent = False
                    break
                if sample_chunk and sample_chunk in norm_rem:
                    still_unsent = True
                else:
                    still_unsent = False
                    break
            except Exception:
                still_unsent = False
                break

        if still_unsent:
            try:
                for send_sel in [
                    'div[aria-label="Send" i][role="button"]',
                    'div[aria-label*="Send" i][role="button"]',
                    'button[aria-label*="Send" i]',
                    'button:has-text("Send")',
                    'div[role="button"]:has-text("Send")',
                    'div[aria-label*="إرسال" i][role="button"]',
                    'div[aria-label*="পাঠান" i][role="button"]',
                ]:
                    send_btn = await page.query_selector(send_sel)
                    if send_btn and await send_btn.is_visible():
                        await send_btn.click(timeout=3000)
                        await asyncio.sleep(1.0)
                        break
            except Exception:
                pass
        return True

    @staticmethod
    async def _open_chat_in_inbox(page, chat):
        """লোড হওয়া কনভার্সেশন বাম দিকের লিস্ট (স্ক্রল করে) অথবা সরাসরি URL থেকে ওপেন করে"""
        c_name = (chat.get("chat_name") or "").strip()
        c_url = (chat.get("chat_url") or "").strip()
        tid = chat.get("thread_id") or AutoReplyEngine._extract_thread_id(c_url)
        r_idx = int(chat.get("row_index", 0) or 0)

        await AutoReplyEngine._dismiss_messenger_popups(page)

        # ১. thread_id দিয়ে বাম দিকের সাইডবার স্ক্রল করে ওপেন
        if tid:
            for _ in range(12):
                loc = page.locator(f'a[href*="/t/{tid}"], a[href*="selected_item_id={tid}"]').first
                if await loc.count() > 0 and await loc.is_visible():
                    await loc.scroll_into_view_if_needed()
                    await loc.click(timeout=5000)
                    await asyncio.sleep(1.8)
                    await AutoReplyEngine._dismiss_messenger_popups(page)
                    return True
                await AutoReplyEngine._scroll_chat_list_step(page)
                await asyncio.sleep(0.6)

        # ২. সাইডবার/বাম কলাম লিস্টের ভেতরেই নাম খুঁজে ক্লিক করা (ডানদিকের চ্যাট হেডার এড়িয়ে)
        if c_name:
            for _ in range(12):
                clicked = await page.evaluate(
                    """(targetName) => {
                        const low = targetName.toLowerCase().trim();
                        const containers = document.querySelectorAll(
                            'div[role="listbox"], div[role="grid"], div[role="list"], div[role="navigation"]'
                        );
                        let nodes = [];
                        containers.forEach(c => {
                            nodes.push(...c.querySelectorAll('div[role="row"], div[role="option"], div[role="listitem"], a[role="link"], a[href]'));
                        });
                        if (nodes.length === 0) {
                            nodes = Array.from(document.querySelectorAll('div[role="row"], div[role="listitem"], div[role="option"]'))
                                .filter(el => el.getBoundingClientRect().left < 480);
                        }
                        for (const el of nodes) {
                            const r = el.getBoundingClientRect();
                            if (r.width < 60 || r.height < 20 || r.left > 520) continue;
                            const firstLine = ((el.innerText || '').split('\\n')[0] || '').trim().toLowerCase();
                            if (firstLine === low || firstLine.startsWith(low)) {
                                el.scrollIntoView({ block: 'center' });
                                el.click();
                                return true;
                            }
                        }
                        return false;
                    }""",
                    c_name,
                )
                if clicked:
                    await asyncio.sleep(1.8)
                    await AutoReplyEngine._dismiss_messenger_popups(page)
                    return True
                await AutoReplyEngine._scroll_chat_list_step(page)
                await asyncio.sleep(0.6)

        # ৩. সরাসরি URL নেভিগেশন ফলব্যাক (Messenger বা Business Suite Inbox URL)
        if c_url and c_url.startswith("http"):
            await page.goto(c_url, timeout=30000, wait_until="domcontentloaded")
            await asyncio.sleep(2.4)
            await AutoReplyEngine._dismiss_messenger_popups(page)
            return True

        # ৪. row_index দিয়ে ক্লিক ফলব্যাক
        rows = page.locator(
            'div[role="grid"] div[role="row"], div[role="row"] a[role="link"], '
            'a[href*="/messages/t/"], a[href*="/messages/e2ee/t/"], '
            'div[role="listbox"] div[role="option"], div[role="list"] div[role="listitem"]'
        )
        if r_idx < await rows.count():
            await rows.nth(r_idx).click()
            await asyncio.sleep(1.8)
            await AutoReplyEngine._dismiss_messenger_popups(page)
            return True
        return False

    @staticmethod
    async def _send_inbox_replies(
        page,
        target_chats,
        limit_int,
        message,
        label,
        source_type="profile",
        account_id="",
        page_name="",
        session_sent_keys=None,
        state_lock=None,
        log_callback=None,
    ):
        """লোড হওয়া বা ইনবক্সের সব কনভার্সেশন একে একে ওপেন করে নির্দিষ্ট লিমিট অনুযায়ী মেসেজ পাঠায়"""
        if session_sent_keys is None:
            session_sent_keys = set()
        sent_count = 0

        if not target_chats:
            scrape_target = max(limit_int * 4, 40)
            target_chats = await AutoReplyEngine._scrape_inbox_chats(page, scrape_target)

        if not target_chats:
            if log_callback:
                log_callback(f"⚠️ [{label}] ইনবক্সে কোনো চ্যাট পাওয়া যায়নি।", "warning")
            return 0

        async def _already_sent_check(c_url, c_name, extra_url=""):
            keys = AutoReplyEngine._build_conv_keys(
                source_type, account_id, page_name, chat_url=c_url, chat_name=c_name, extra_url=extra_url
            )
            if state_lock:
                async with state_lock:
                    in_sess = any(k in session_sent_keys for k in keys)
            else:
                in_sess = any(k in session_sent_keys for k in keys)
            if in_sess:
                return True, keys
            if AutoReplyEngine.is_conversation_already_sent(
                source_type, account_id, page_name, chat_url=c_url, chat_name=c_name, extra_url=extra_url
            ):
                return True, keys
            return False, keys

        async def _mark_sent(keys, c_url, c_name, extra_url="", record_db=True):
            if state_lock:
                async with state_lock:
                    session_sent_keys.update(keys)
            else:
                session_sent_keys.update(keys)
            if record_db:
                AutoReplyEngine.record_sent_conversation(
                    source_type,
                    account_id,
                    page_name,
                    chat_url=c_url,
                    chat_name=c_name,
                    extra_url=extra_url,
                    message=message,
                )

        for chat in target_chats:
            if AutoReplyEngine.stop_flag or sent_count >= limit_int or page.is_closed():
                break
            c_name = chat.get("chat_name", f"Chat #{sent_count + 1}")
            c_url = chat.get("chat_url", "")

            done_before, pre_keys = await _already_sent_check(c_url, c_name)
            if done_before:
                if log_callback:
                    log_callback(f"  ⏭️ [{label} -> {c_name}] আগেই মেসেজ পাঠানো হয়েছে — স্কিপ।", "info")
                continue

            try:
                opened = await AutoReplyEngine._open_chat_in_inbox(page, chat)
                if not opened:
                    continue

                current_url = page.url or ""
                done_after, post_keys = await _already_sent_check(c_url, c_name, current_url)
                if done_after:
                    await _mark_sent(post_keys, c_url, c_name, current_url, record_db=False)
                    if log_callback:
                        log_callback(f"  ⏭️ [{label} -> {c_name}] একই কনভার্সেশন আগেই মেসেজ পেয়েছে — স্কিপ।", "info")
                    continue

                if await AutoReplyEngine._is_message_already_in_chat(page, message):
                    await _mark_sent(post_keys, c_url, c_name, current_url, record_db=True)
                    if log_callback:
                        log_callback(f"  ⏭️ [{label} -> {c_name}] এই মেসেজ আগে থেকেই চ্যাটে আছে — স্কিপ।", "info")
                    continue

                if await AutoReplyEngine._find_and_send_message(page, message):
                    sent_count += 1
                    await _mark_sent(post_keys, c_url, c_name, current_url, record_db=True)
                    if log_callback:
                        log_callback(f"  ✅ [{label} -> {c_name}] মেসেজ সফল ({sent_count}/{limit_int})", "success")
                else:
                    if log_callback:
                        log_callback(f"  ⚠️ [{label} -> {c_name}] মেসেজ পাঠানো যায়নি (রিপ্লাই বন্ধ/বক্স নেই)", "warning")
                await AutoReplyEngine._interruptible_sleep(1.6)
            except Exception as ex:
                if log_callback:
                    log_callback(f"  ⚠️ [{label} -> {c_name}] এরর: {ex}", "warning")
                continue

        if log_callback:
            log_callback(f"📊 [{label}] মোট {sent_count}/{limit_int}টি মেসেজ পাঠানো সম্পন্ন।", "info")
        return sent_count

    @staticmethod
    async def process_broadcast_logic_async(
        selected_ids,
        selected_pages,
        selected_chats,
        message,
        limit=10,
        max_threads=2,
        bg_mode=False,
        log_callback=None,
    ):
        """লোড করা কনভার্সেশন (অথবা সরাসরি ইনবক্স) মাল্টি-থ্রেডে ওপেন করে প্রতি আইডি/পেজ লিমিট অনুযায়ী মেসেজ পাঠায়"""
        AutoReplyEngine.stop_flag = False
        try:
            limit_int = max(1, int(limit)) if limit else 10
        except (ValueError, TypeError):
            limit_int = 10

        try:
            threads_int = max(1, int(max_threads))
        except (ValueError, TypeError):
            threads_int = 2

        accounts_map = {str(a.get("id")): a for a in profile_manager.load_accounts()}
        all_pages = profile_manager.load_pages()
        pages_by_uid = {f"{p.get('owner_id')}::{p.get('page_name')}": p for p in all_pages if p.get("page_name")}
        pages_by_name = {str(p.get("page_name")): p for p in all_pages if p.get("page_name")}

        structured_chats = [c for c in (selected_chats or []) if isinstance(c, dict)]

        grouped_profiles = {}
        grouped_pages = {}
        if structured_chats:
            for c in structured_chats:
                if c.get("source_type") == "page":
                    p_uid = f"{c.get('account_id')}::{c.get('page_name')}"
                    grouped_pages.setdefault(p_uid, []).append(c)
                else:
                    grouped_profiles.setdefault(str(c.get("account_id")), []).append(c)
            target_profile_ids = list(grouped_profiles.keys())
            target_page_keys = list(grouped_pages.keys())
        else:
            target_profile_ids = [str(x) for x in (selected_ids or [])]
            target_page_keys = [str(x) for x in (selected_pages or [])]

        # অ্যাকাউন্ট-ভিত্তিক বান্ডিল তৈরি যাতে প্রতিটি অ্যাকাউন্টের জন্য একটিই ব্রাউজার থ্রেড চলে
        work_by_account = {}
        for aid in target_profile_ids:
            if aid in accounts_map:
                work_by_account.setdefault(aid, {"acc": accounts_map[aid], "do_profile": False, "pages": []})
                work_by_account[aid]["do_profile"] = True

        for page_key in target_page_keys:
            p_info = AutoReplyEngine._resolve_page_entry(page_key, pages_by_uid, pages_by_name)
            page_name = str(p_info.get("page_name") or page_key)
            owner_id = str(p_info.get("owner_id", ""))
            if not owner_id or owner_id not in accounts_map:
                continue
            work_by_account.setdefault(owner_id, {"acc": accounts_map[owner_id], "do_profile": False, "pages": []})
            work_by_account[owner_id]["pages"].append((page_key, page_name, p_info))

        session_sent_keys = set()
        state_lock = asyncio.Lock()
        semaphore = asyncio.Semaphore(threads_int)
        total_sent = 0

        if log_callback:
            mode_txt = "Background (হাইড)" if bg_mode else "Window Open (দৃশ্যমান)"
            log_callback(
                f"🚀 Auto Reply শুরু [{mode_txt}] | আইডি: {len(target_profile_ids)} | পেজ: {len(target_page_keys)} | লিমিট/ইউনিট: {limit_int} | থ্রেড: {threads_int}",
                "info",
            )

        async def _broadcast_worker(aid, bundle):
            nonlocal total_sent
            if AutoReplyEngine.stop_flag:
                return
            async with semaphore:
                if AutoReplyEngine.stop_flag:
                    return
                acc = bundle["acc"]
                acc_name = acc.get("name") or aid
                user_data_dir = os.path.abspath(f"./browser_sessions/{aid}")
                os.makedirs(user_data_dir, exist_ok=True)
                cleanup_profile_locks(user_data_dir)
                proxy_cfg = format_proxy(acc.get("proxy"))

                if log_callback:
                    log_callback(f"🔓 ব্রাউজার ওপেন হচ্ছে: {acc_name} ({aid})", "warning")

                async with async_playwright() as p:
                    context = None
                    try:
                        context = await p.chromium.launch_persistent_context(
                            user_data_dir=user_data_dir,
                            headless=bool(bg_mode),
                            proxy=proxy_cfg,
                            user_agent=DEFAULT_USER_AGENT,
                            viewport={"width": 1280, "height": 760},
                            args=[
                                "--disable-notifications",
                                "--disable-blink-features=AutomationControlled",
                                "--disable-infobars",
                                "--no-sandbox",
                                "--disable-dev-shm-usage",
                            ],
                        )
                        await context.add_init_script(STEALTH_INIT_SCRIPT)
                        page = context.pages[0] if context.pages else await context.new_page()

                        if bundle["do_profile"] and not AutoReplyEngine.stop_flag:
                            ready = await AutoReplyEngine._open_inbox_for_unit(page, context, acc, None, log_callback)
                            if ready and not AutoReplyEngine.stop_flag:
                                sent_here = await AutoReplyEngine._send_inbox_replies(
                                    page,
                                    grouped_profiles.get(aid, []),
                                    limit_int,
                                    message,
                                    f"ID: {acc_name}",
                                    source_type="profile",
                                    account_id=aid,
                                    page_name="",
                                    session_sent_keys=session_sent_keys,
                                    state_lock=state_lock,
                                    log_callback=log_callback,
                                )
                                async with state_lock:
                                    total_sent += sent_here

                        for page_key, page_name, p_info in bundle["pages"]:
                            if AutoReplyEngine.stop_flag or page.is_closed():
                                break
                            ready = await AutoReplyEngine._open_inbox_for_unit(page, context, acc, p_info, log_callback)
                            if ready and not AutoReplyEngine.stop_flag:
                                chat_list = grouped_pages.get(f"{aid}::{page_name}") or grouped_pages.get(page_key) or []
                                sent_here = await AutoReplyEngine._send_inbox_replies(
                                    page,
                                    chat_list,
                                    limit_int,
                                    message,
                                    f"Page: {page_name}",
                                    source_type="page",
                                    account_id=aid,
                                    page_name=page_name,
                                    session_sent_keys=session_sent_keys,
                                    state_lock=state_lock,
                                    log_callback=log_callback,
                                )
                                async with state_lock:
                                    total_sent += sent_here
                    except Exception as e:
                        if log_callback:
                            log_callback(f"❌ [{acc_name}] ত্রুটি: {e}", "error")
                    finally:
                        if context:
                            try:
                                await context.close()
                            except Exception:
                                pass

        await asyncio.gather(*[_broadcast_worker(aid, b) for aid, b in work_by_account.items()])

        if log_callback:
            if AutoReplyEngine.stop_flag:
                log_callback(f"🛑 Auto Reply থামানো হয়েছে! (মোট সফল মেসেজ: {total_sent})", "warning")
            else:
                log_callback(f"✅ অটো-রিপ্লাই ও ব্রডকাস্ট সম্পন্ন হয়েছে! (মোট সফল মেসেজ: {total_sent})", "success")