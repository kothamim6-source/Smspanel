import os
import re
import gc
import asyncio
import threading
import random
from concurrent.futures import ThreadPoolExecutor, as_completed
from playwright.async_api import async_playwright
import customtkinter as ctk
import profile_manager
from login_bot import FacebookLoginBot
from utils import (
    cleanup_profile_locks,
    format_proxy,
    get_thread_event_loop,
    safely_close_loop,
    append_textbox_line,
    DEFAULT_USER_AGENT,
    STEALTH_INIT_SCRIPT,
)


class FacebookReelsCommenterEngine:
    def __init__(self):
        self.is_running = False
        self.is_paused = False
        self.pause_event = threading.Event()
        self.pause_event.set()
        self.login_helper = FacebookLoginBot()

    def stop(self):
        self.is_running = False
        self.is_paused = False
        self.pause_event.set()

    def pause(self):
        self.is_paused = True
        self.pause_event.clear()

    def resume(self):
        self.is_paused = False
        self.pause_event.set()

    async def wait_if_paused(self):
        while not self.pause_event.is_set() and self.is_running:
            await asyncio.sleep(0.15)

    async def ensure_logged_in(self, page, context, account_data, log_callback=None):
        """লগইন যাচাই ও অটো-লগইন; ব্যর্থ হলে সরাসরি Dead-Issues ফোল্ডারে পাঠায়"""
        acc_name = account_data.get("name", account_data.get("id", ""))
        ok, state = await self.login_helper.ensure_authenticated(
            page, context, account_data, log_callback=log_callback
        )
        if ok:
            if log_callback:
                log_callback(f"🟢 [{acc_name}] লগইন ভেরিফাই সফল!", "green")
            return True

        if log_callback:
            log_callback(
                f"❌ [{acc_name}] লগইন ব্যর্থ ({state})! আইডিটি Dead-Issues ফোল্ডারে সরানো হয়েছে।",
                "red",
            )
        return False

    async def human_type(self, page, text):
        try:
            await page.keyboard.insert_text(text)
            return
        except Exception:
            pass
        for char in text:
            if not self.is_running or page.is_closed():
                break
            await self.wait_if_paused()
            try:
                await page.keyboard.type(char)
                await asyncio.sleep(random.uniform(0.015, 0.04))
            except Exception:
                break

    async def _switch_via_profile_menu(self, page, target_page_name):
        """প্রোফাইল অবতার মেনু থেকে পেজে সুইচ করার নিরাপদ ফলব্যাক"""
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
                    page_opt = dialog_scope.get_by_text(target_page_name, exact=True).first
                    if await page_opt.count() == 0 or not await page_opt.is_visible():
                        for all_prof_sel in [
                            'div[role="button"]:has-text("See all profiles")',
                            'span:has-text("See all profiles")',
                            'span:has-text("সব প্রোফাইল দেখুন")',
                            'span:has-text("عرض كل الملفات")',
                        ]:
                            ap_btn = dialog_scope.locator(all_prof_sel).first
                            if await ap_btn.count() > 0 and await ap_btn.is_visible():
                                await ap_btn.click(force=True, timeout=3000)
                                await asyncio.sleep(1.5)
                                break
                        page_opt = dialog_scope.get_by_text(target_page_name, exact=True).first
                        if await page_opt.count() == 0 or not await page_opt.is_visible():
                            page_opt = dialog_scope.get_by_text(target_page_name, exact=False).first

                    if await page_opt.count() > 0 and await page_opt.is_visible():
                        await page_opt.click(force=True, timeout=4000)
                        await asyncio.sleep(2.5)
                        confirm_btn = page.locator(
                            'div[role="dialog"] div[role="button"]:has-text("Switch"), '
                            'div[role="dialog"] div[aria-label="Switch" i], '
                            'div[role="dialog"] div[role="button"]:has-text("সুইচ"), '
                            'div[role="dialog"] div[role="button"]:has-text("تبديل")'
                        ).first
                        if await confirm_btn.count() > 0 and await confirm_btn.is_visible():
                            await confirm_btn.click()
                            await asyncio.sleep(2.5)
                        return True
                    await page.keyboard.press("Escape")
                    break
        except Exception:
            pass
        return False

    async def _switch_back_to_personal_if_needed(self, page, account_name=""):
        """আগে পেজ সুইচ করা থাকলে মেইন প্রোফাইলের জন্য মূল পার্সোনাল প্রোফাইলে ফিরে যায়"""
        try:
            cookies = await page.context.cookies()
            if not any(c.get("name") == "i_user" and c.get("value") for c in cookies):
                return
            await page.goto("https://www.facebook.com/", wait_until="domcontentloaded", timeout=30000)
            await asyncio.sleep(2.0)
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
                    if account_name:
                        sw_locators.append(dialog_scope.get_by_text(account_name, exact=True).first)
                    for sb in sw_locators:
                        if await sb.count() > 0 and await sb.is_visible():
                            await sb.click(force=True, timeout=3000)
                            await asyncio.sleep(2.5)
                            return
                    await page.keyboard.press("Escape")
                    break
        except Exception:
            pass

    async def switch_to_facebook_page(self, page, target_page_name, page_url="", account_name="", log_callback=None):
        try:
            if page.is_closed():
                return False
            if not target_page_name or target_page_name in ["Main Profile", "All Pages"]:
                await self._switch_back_to_personal_if_needed(page, account_name)
                if log_callback:
                    log_callback(f"👤 মেইন প্রোফাইল [{account_name}] দিয়ে ব্যবহার করা হচ্ছে...", "info")
                return True

            if log_callback:
                log_callback(f"🔄 পেজে সুইচ করা হচ্ছে: {target_page_name}...", "info")

            if page_url and page_url.startswith("http") and "business.facebook.com" not in page_url.lower():
                await page.goto(page_url, wait_until="domcontentloaded", timeout=30000)
            else:
                await page.goto(
                    "https://www.facebook.com/pages/?category=your_pages",
                    wait_until="domcontentloaded",
                    timeout=30000,
                )
                await asyncio.sleep(2.0)
                page_link = page.get_by_role("link", name=target_page_name).first
                if await page_link.count() > 0 and await page_link.is_visible():
                    await page_link.click()
                else:
                    txt_loc = page.get_by_text(target_page_name, exact=True).first
                    if await txt_loc.count() > 0 and await txt_loc.is_visible():
                        await txt_loc.click()

            if "login" in page.url.lower() or "checkpoint" in page.url.lower():
                if log_callback:
                    log_callback("⚠️ আইডি লগইন অবস্থায় নেই বা চেকপয়েন্টে আছে!", "yellow")
                return False

            await asyncio.sleep(2.0)
            for sel in [
                'div[aria-label="Switch Now" i]',
                'div[aria-label="Switch" i]',
                'div[role="button"]:has-text("Switch Now")',
                'div[role="button"]:has-text("Use Page")',
                'div[role="button"]:has-text("تبديل الآن")',
                'div[role="button"]:has-text("সুইচ করুন")',
            ]:
                btn = page.locator(sel).first
                if await btn.count() > 0 and await btn.is_visible():
                    await btn.click()
                    await asyncio.sleep(2.5)
                    confirm_btn = page.locator(
                        'div[role="dialog"] div[role="button"]:has-text("Switch"), '
                        'div[role="dialog"] div[aria-label="Switch" i], '
                        'div[role="dialog"] div[role="button"]:has-text("সুইচ"), '
                        'div[role="dialog"] div[role="button"]:has-text("تبديل")'
                    ).first
                    if await confirm_btn.count() > 0 and await confirm_btn.is_visible():
                        await confirm_btn.click()
                        await asyncio.sleep(2.5)
                    return True

            if await self._switch_via_profile_menu(page, target_page_name):
                return True

            try:
                cookies = await page.context.cookies()
                if any(c.get("name") == "i_user" and c.get("value") for c in cookies):
                    return True
            except Exception:
                pass

            if log_callback:
                log_callback(f"❌ '{target_page_name}' পেজে সুইচ করা যায়নি!", "red")
            return False
        except Exception as e:
            if log_callback:
                log_callback(f"⚠️ পেজ সুইচ সতর্কতা: {e}", "yellow")
            return False

    async def fetch_random_reel_url(self, page, log_callback=None):
        try:
            if page.is_closed():
                return ""
            if log_callback:
                log_callback("🎲 র্যান্ডম রিলস খুঁজে বের করা হচ্ছে...", "info")
            await page.goto("https://www.facebook.com/reels/", wait_until="domcontentloaded", timeout=30000)
            await asyncio.sleep(3)
            for _ in range(2):
                await page.evaluate("window.scrollBy(0, 800)")
                await asyncio.sleep(1)

            links = await page.eval_on_selector_all("a[href*='/reel/']", "elements => elements.map(e => e.href)")
            valid_links = [l for l in links if "/reel/" in l]
            if valid_links:
                selected_reel = random.choice(valid_links)
                if log_callback:
                    log_callback(f"🎯 র্যান্ডম রিলস সিলেক্টেড: {selected_reel}", "green")
                return selected_reel
        except Exception as e:
            if log_callback:
                log_callback(f"⚠️ র্যান্ডম রিলস ফেচ সমস্যা: {e}", "yellow")
        return "https://www.facebook.com/reels/"

    async def _find_visible_comment_box(self, page):
        """ভাষা-নিরপেক্ষভাবে রিলস/পোস্টের ভিজিবল কমেন্ট বক্স খুঁজে বের করে"""
        comment_selectors = [
            'div[aria-label*="Write a reply" i][contenteditable="true"]',
            'div[aria-label*="Write a comment" i][contenteditable="true"]',
            'div[aria-label*="Write a public comment" i][contenteditable="true"]',
            'div[aria-label*="Add a comment" i][contenteditable="true"]',
            'div[aria-label*="কমেন্ট" i][contenteditable="true"]',
            'div[aria-label*="মন্তব্য" i][contenteditable="true"]',
            'div[aria-label*="تعليق" i][contenteditable="true"]',
            'div[data-lexical-editor="true"][contenteditable="true"]',
            'div[role="textbox"][contenteditable="true"]',
        ]
        for sel in comment_selectors:
            try:
                els = await page.query_selector_all(sel)
                for el in els:
                    if el and await el.is_visible():
                        box = await el.bounding_box()
                        if box and box["width"] > 80 and box["height"] > 14 and box["y"] > 50:
                            return el
            except Exception:
                continue
        return None

    async def _open_comment_drawer_or_placeholder(self, page, log_callback=None):
        """রিলসের কমেন্ট প্যানেল বা কমেন্ট প্লেসহোল্ডার ক্লিক করে ইনপুট বক্স সক্রিয় করে"""
        icon_selectors = [
            'div[aria-label="Comment" i][role="button"]',
            'div[aria-label="Comments" i][role="button"]',
            'div[aria-label*="Leave a comment" i]',
            'div[aria-label*="View comments" i]',
            'div[aria-label*="কমেন্ট" i][role="button"]',
            'div[aria-label*="মন্তব্য" i][role="button"]',
            'div[aria-label="تعليق"][role="button"]',
            'div[aria-label="التعليقات"][role="button"]',
            'div[aria-label*="تعليق" i][role="button"]',
            'div[role="button"]:has-text("Add a comment")',
            'div[role="button"]:has-text("Write a comment")',
            'div[role="button"]:has-text("মন্তব্য লিখুন")',
            'div[role="button"]:has-text("اكتب تعليق")',
            'div[aria-label="Comment"]',
            'div[aria-label="Comments"]',
        ]
        for icon_sel in icon_selectors:
            try:
                icons = await page.query_selector_all(icon_sel)
                for icon in icons:
                    if icon and await icon.is_visible():
                        box = await icon.bounding_box()
                        if box and box["y"] > 60:
                            await icon.click()
                            await asyncio.sleep(2.0)
                            found = await self._find_visible_comment_box(page)
                            if found:
                                return found
            except Exception:
                continue

        try:
            clicked = await page.evaluate(
                """() => {
                    const keywords = [
                        'comment', 'comments', 'write a comment', 'add a comment',
                        'মন্তব্য', 'কমেন্ট', 'تعليق', 'التعليقات', 'اكتب تعليق',
                        'comentar', 'commenter', 'komentar', 'bình luận', 'коммент'
                    ];
                    const candidates = Array.from(document.querySelectorAll('div[role="button"], button, span[role="button"]'));
                    for (const el of candidates) {
                        const rect = el.getBoundingClientRect();
                        if (rect.width < 10 || rect.height < 10 || rect.top < 60) continue;
                        const label = (el.getAttribute('aria-label') || '').toLowerCase();
                        const txt = (el.innerText || '').trim().toLowerCase();
                        if (keywords.some(k => label.includes(k) || txt === k || txt.includes('add a comment') || txt.includes('write a comment'))) {
                            el.click();
                            return true;
                        }
                    }
                    return false;
                }"""
            )
            if clicked:
                if log_callback:
                    log_callback("💬 কমেন্ট বাটনে ক্লিক করে বক্স ওপেন করা হচ্ছে...", "info")
                await asyncio.sleep(2.5)
                found = await self._find_visible_comment_box(page)
                if found:
                    return found
        except Exception:
            pass

        try:
            await page.mouse.wheel(0, 350)
            await asyncio.sleep(1.5)
            found = await self._find_visible_comment_box(page)
            if found:
                return found
        except Exception:
            pass

        return None

    async def post_comment_on_reel(
        self, page, reel_url, comment_text, top_comment_hijack=False, log_callback=None
    ):
        try:
            if not self.is_running or not reel_url or page.is_closed():
                return False
            await self.wait_if_paused()

            clean_url = reel_url.strip()
            if log_callback:
                log_callback(f"🔗 রিলস ওপেন হচ্ছে: {clean_url}", "info")
            await page.goto(clean_url, wait_until="domcontentloaded", timeout=40000)

            try:
                await page.wait_for_selector(
                    'video, div[role="textbox"][contenteditable="true"], div[role="button"]',
                    timeout=8000,
                )
            except Exception:
                pass
            await asyncio.sleep(3.0)

            pass_loc = page.locator('input[type="password"], input#pass')
            has_login_form = False
            for _pi in range(min(await pass_loc.count(), 4)):
                try:
                    if await pass_loc.nth(_pi).is_visible():
                        has_login_form = True
                        break
                except Exception:
                    continue
            if "login" in page.url.lower() or "checkpoint" in page.url.lower() or has_login_form:
                if log_callback:
                    log_callback("❌ আইডি লগইন অবস্থায় নেই বা সেশন আউট হয়েছে!", "red")
                return False

            comment_box = await self._find_visible_comment_box(page)
            if not comment_box:
                comment_box = await self._open_comment_drawer_or_placeholder(page, log_callback)

            if top_comment_hijack:
                if log_callback:
                    log_callback("⚡ টপ কমেন্ট হাইজ্যাক (Top Hijack) সক্রিয় করা হচ্ছে...", "info")
                try:
                    replied = False
                    for r_sel in [
                        'div[aria-label*="Reply to" i]',
                        'div[aria-label="Reply" i]',
                        'div[aria-label*="رد" i]',
                        'div[aria-label*="উত্তর" i]',
                        'div[role="button"]:has-text("Reply")',
                        'div[role="button"]:has-text("رد")',
                        'div[role="button"]:has-text("উত্তর")',
                    ]:
                        r_btns = await page.query_selector_all(r_sel)
                        for r_btn in r_btns:
                            if r_btn and await r_btn.is_visible():
                                box = await r_btn.bounding_box()
                                if box and box["y"] > 60:
                                    await r_btn.scroll_into_view_if_needed()
                                    await asyncio.sleep(0.3)
                                    await r_btn.click()
                                    await asyncio.sleep(1.2)
                                    replied = True
                                    if log_callback:
                                        log_callback("🎯 টপ কমেন্টের 'Reply' বাটনে ক্লিক করা হয়েছে!", "green")
                                    break
                        if replied:
                            break
                    if replied:
                        new_box = await self._find_visible_comment_box(page)
                        if new_box:
                            comment_box = new_box
                except Exception as e:
                    if log_callback:
                        log_callback(f"⚠️ টপ হাইজ্যাক সতর্কতা: {e}", "yellow")

            if comment_box and self.is_running and not page.is_closed():
                await comment_box.scroll_into_view_if_needed()
                await asyncio.sleep(0.3)
                await comment_box.click()
                await asyncio.sleep(0.5)
                if log_callback:
                    log_callback("✍️ কমেন্ট/রিপ্লাই লেখা হচ্ছে...", "info")
                await self.human_type(page, comment_text)
                await asyncio.sleep(0.6)
                await page.keyboard.press("Enter")

                sample_chunk = re.sub(r"\s+", " ", str(comment_text or "")).strip().lower()[:12]
                still_unsent = False
                for _ in range(4):
                    await asyncio.sleep(0.6)
                    try:
                        raw_rem = await comment_box.inner_text()
                        norm_rem = re.sub(r"[\s\u200b\ufeff]+", " ", str(raw_rem or "")).strip().lower()
                        if not norm_rem or (sample_chunk and sample_chunk not in norm_rem):
                            still_unsent = False
                            break
                        if sample_chunk and sample_chunk in norm_rem:
                            still_unsent = True
                    except Exception:
                        still_unsent = False
                        break

                if still_unsent:
                    try:
                        for s_sel in [
                            'form div[aria-label="Comment" i]',
                            'div[aria-label="Reply" i][role="button"]',
                            'div[aria-label="تعليق"][role="button"]',
                            'div[role="button"]:has-text("Post")',
                        ]:
                            s_btn = await page.query_selector(s_sel)
                            if s_btn and await s_btn.is_visible():
                                await s_btn.click()
                                break
                    except Exception:
                        pass

                await asyncio.sleep(2.0)
                return True

            if log_callback:
                log_callback(f"⚠️ কমেন্ট বক্স খুঁজে পাওয়া যায়নি! (URL: {page.url[:60]})", "yellow")
            return False
        except Exception as e:
            if log_callback:
                log_callback(f"❌ কমেন্ট এরর: {e}", "red")
            return False


class FacebookReelsCommenterPopup(ctk.CTkToplevel):
    def __init__(self, master=None):
        super().__init__(master)
        self.engine = FacebookReelsCommenterEngine()
        self._campaign_thread = None
        self.geometry("950x840")
        self.title("⚡ Facebook Reels Auto Comment & Hijack Pro")
        self.configure(fg_color="#0d0f18")
        self.attributes("-topmost", True)
        self.protocol("WM_DELETE_WINDOW", self._on_close)
        self._setup_ui()

    def _safe_after(self, fn):
        try:
            if self.winfo_exists():
                self.after(0, fn)
        except Exception:
            pass

    def _on_close(self):
        self.engine.stop()
        self.destroy()

    def _minimize_window(self):
        try:
            self.iconify()
        except Exception:
            pass

    def _setup_ui(self):
        self.main_container = ctk.CTkFrame(
            self, fg_color="#121526", border_color="#ff2a6d", border_width=2, corner_radius=12
        )
        self.main_container.pack(fill="both", expand=True, padx=6, pady=6)

        header = ctk.CTkFrame(self.main_container, fg_color="transparent")
        header.pack(fill="x", padx=15, pady=(10, 6))
        ctk.CTkLabel(
            header,
            text="⚡ Facebook Reels Auto Comment & Hijack Pro (Rotation & Limit Engine)",
            font=ctk.CTkFont(size=14, weight="bold"),
            text_color="#ffffff",
        ).pack(side="left")

        ctk.CTkButton(
            header, text="🗕", width=32, height=24, fg_color="#21262d", hover_color="#30363d", command=self._minimize_window
        ).pack(side="right")

        cfg = ctk.CTkFrame(self.main_container, fg_color="transparent")
        cfg.pack(fill="x", padx=15, pady=6)

        ctk.CTkLabel(cfg, text="Select Folder:", text_color="#8f9bb3", font=ctk.CTkFont(size=11)).grid(
            row=0, column=0, sticky="w", pady=4
        )
        folders = ["All"] + profile_manager.get_all_folders()
        self.folder_opt = ctk.CTkOptionMenu(
            cfg, values=folders, width=180, height=26, fg_color="#1a1e36", text_color="#00ffcc", command=self.update_pages_list
        )
        self.folder_opt.set("All")
        self.folder_opt.grid(row=0, column=1, padx=(4, 15), pady=4, sticky="w")

        ctk.CTkLabel(cfg, text="Select Pages:", text_color="#8f9bb3", font=ctk.CTkFont(size=11)).grid(
            row=0, column=2, sticky="w", pady=4
        )
        self.pages_opt = ctk.CTkOptionMenu(
            cfg, values=["All Pages", "Main Profile"], width=180, height=26, fg_color="#1a1e36", text_color="#ffb700"
        )
        self.pages_opt.grid(row=0, column=3, padx=4, pady=4, sticky="w")

        ctk.CTkButton(
            cfg, text="🔄", width=32, height=26, fg_color="#1f274a", command=lambda: self.update_pages_list(self.folder_opt.get())
        ).grid(row=0, column=4, padx=4, pady=4)
        self.update_pages_list(self.folder_opt.get())

        params1 = ctk.CTkFrame(self.main_container, fg_color="transparent")
        params1.pack(fill="x", padx=15, pady=4)

        ctk.CTkLabel(params1, text="Min Delay (s):", text_color="#8f9bb3", font=ctk.CTkFont(size=11)).pack(side="left")
        self.min_delay_entry = ctk.CTkEntry(params1, width=40, height=24, fg_color="#1a1e36", justify="center")
        self.min_delay_entry.insert(0, "6")
        self.min_delay_entry.pack(side="left", padx=(4, 10))

        ctk.CTkLabel(params1, text="Max Delay (s):", text_color="#8f9bb3", font=ctk.CTkFont(size=11)).pack(side="left")
        self.max_delay_entry = ctk.CTkEntry(params1, width=40, height=24, fg_color="#1a1e36", justify="center")
        self.max_delay_entry.insert(0, "12")
        self.max_delay_entry.pack(side="left", padx=(4, 15))

        self.hijack_chk = ctk.CTkCheckBox(
            params1, text="Top Hijack", text_color="#8f9bb3", font=ctk.CTkFont(size=11), fg_color="#ff2a6d"
        )
        self.hijack_chk.pack(side="left", padx=4)

        params2 = ctk.CTkFrame(self.main_container, fg_color="#191d33", border_color="#ff2a6d", border_width=1, corner_radius=8)
        params2.pack(fill="x", padx=15, pady=6)
        g2 = ctk.CTkFrame(params2, fg_color="transparent")
        g2.pack(fill="x", padx=10, pady=8)

        ctk.CTkLabel(g2, text="Max Threads:", text_color="#00e5ff", font=ctk.CTkFont(size=11, weight="bold")).pack(
            side="left", padx=(0, 4)
        )
        self.threads_entry = ctk.CTkEntry(g2, width=40, height=24, fg_color="#121526", justify="center")
        self.threads_entry.insert(0, "2")
        self.threads_entry.pack(side="left", padx=(0, 15))

        ctk.CTkLabel(g2, text="🔄 Rotation:", text_color="#3fb950", font=ctk.CTkFont(size=11, weight="bold")).pack(
            side="left", padx=(0, 4)
        )
        self.rotation_entry = ctk.CTkEntry(g2, width=40, height=24, fg_color="#121526", justify="center")
        self.rotation_entry.insert(0, "1")
        self.rotation_entry.pack(side="left", padx=(0, 15))

        ctk.CTkLabel(g2, text="🎯 Comments/ID:", text_color="#ffb700", font=ctk.CTkFont(size=11, weight="bold")).pack(
            side="left", padx=(0, 4)
        )
        self.comments_per_id_entry = ctk.CTkEntry(g2, width=40, height=24, fg_color="#121526", justify="center")
        self.comments_per_id_entry.insert(0, "1")
        self.comments_per_id_entry.pack(side="left", padx=(0, 15))

        self.background_chk = ctk.CTkCheckBox(
            g2, text="🚀 Headless", text_color="#00ffcc", font=ctk.CTkFont(size=11, weight="bold"), fg_color="#0088cc"
        )
        self.background_chk.pack(side="right", padx=4)

        txt_frame = ctk.CTkFrame(self.main_container, fg_color="transparent")
        txt_frame.pack(fill="x", padx=15, pady=6)

        ctk.CTkLabel(
            txt_frame,
            text="Reels Links (খালি রাখলে র্যান্ডম রিলসে কমেন্ট হবে, লিংক দিলে শেষ হয়ে গেলে টুলস অটো বন্ধ হবে):",
            text_color="#8f9bb3",
            font=ctk.CTkFont(size=11),
        ).pack(anchor="w")
        self.links_box = ctk.CTkTextbox(
            txt_frame,
            height=85,
            fg_color="#1a1e36",
            border_color="#2b3258",
            border_width=1,
            text_color="#00e5ff",
            font=ctk.CTkFont(family="Consolas", size=10),
        )
        self.links_box.pack(fill="x", pady=(2, 6))

        ctk.CTkLabel(txt_frame, text="Comment Text:", text_color="#8f9bb3", font=ctk.CTkFont(size=11)).pack(anchor="w")
        self.comment_entry = ctk.CTkEntry(txt_frame, height=28, fg_color="#1a1e36", text_color="#ffffff")
        self.comment_entry.pack(fill="x", pady=(2, 0))
        self.comment_entry.insert(0, "Nice video! Check out my profile ❤️")

        cards = ctk.CTkFrame(self.main_container, fg_color="transparent")
        cards.pack(fill="x", padx=15, pady=6)

        for title, attr, bg, border, fg in [
            ("● SUCCESSFUL", "lbl_succ", "#0e261f", "#00e676", "#00e676"),
            ("● FAILED", "lbl_fail", "#2e141a", "#ff3366", "#ff3366"),
        ]:
            c = ctk.CTkFrame(cards, fg_color=bg, border_color=border, border_width=1, corner_radius=8, height=45)
            c.pack(side="left", expand=True, fill="both", padx=4)
            c.pack_propagate(False)
            ctk.CTkLabel(c, text=title, text_color=fg, font=ctk.CTkFont(size=10, weight="bold")).pack(
                anchor="w", padx=8, pady=(2, 0)
            )
            lbl = ctk.CTkLabel(c, text="0", text_color="#ffffff", font=ctk.CTkFont(size=14, weight="bold"))
            lbl.pack(anchor="w", padx=8)
            setattr(self, attr, lbl)

        self.console = ctk.CTkTextbox(
            self.main_container,
            height=130,
            fg_color="#090a10",
            border_color="#1f253d",
            border_width=1,
            text_color="#00ffcc",
            font=ctk.CTkFont(family="Consolas", size=10),
        )
        self.console.pack(fill="both", expand=True, padx=15, pady=(4, 8))
        for tag_n, col in [("cyan", "#00e5ff"), ("green", "#00e676"), ("red", "#ff3366"), ("yellow", "#ffb700")]:
            self.console.tag_config(tag_n, foreground=col)
        self.log("[SYSTEM READY] // Reels Auto Comment & Hijack Engine Active...", "cyan")

        footer = ctk.CTkFrame(self.main_container, fg_color="transparent")
        footer.pack(fill="x", padx=15, pady=(0, 8))

        self.btn_start = ctk.CTkButton(
            footer, text="▶ Start", fg_color="#2ea043", hover_color="#238636", width=110, height=32, command=self.start_campaign
        )
        self.btn_start.pack(side="left", padx=(0, 8))

        self.btn_pause = ctk.CTkButton(
            footer,
            text="⏸ Pause",
            fg_color="#b28f00",
            hover_color="#8c7000",
            width=110,
            height=32,
            command=self.toggle_pause,
            state="disabled",
        )
        self.btn_pause.pack(side="left", padx=8)

        self.btn_stop = ctk.CTkButton(
            footer,
            text="⏹ Stop",
            fg_color="#da3633",
            hover_color="#b62324",
            text_color="#ffffff",
            width=110,
            height=32,
            command=self.stop_campaign,
            state="disabled",
        )
        self.btn_stop.pack(side="right")

    def update_pages_list(self, folder_name):
        folders = ["All"] + profile_manager.get_all_folders()
        self.folder_opt.configure(values=folders)
        if folder_name not in folders:
            folder_name = "All"
        self.folder_opt.set(folder_name)
        accounts = profile_manager.load_accounts_by_folder(folder_name)
        acc_ids = {str(acc.get("id")) for acc in accounts}
        all_pages = profile_manager.load_pages()
        filtered_pages = ["All Pages", "Main Profile"]
        for p in all_pages:
            if str(p.get("owner_id")) in acc_ids:
                p_name = p.get("page_name")
                if p_name and p_name not in filtered_pages:
                    filtered_pages.append(p_name)
        self.pages_opt.configure(values=filtered_pages)
        if self.pages_opt.get() not in filtered_pages:
            self.pages_opt.set("All Pages")

    def log(self, text, tag="cyan"):
        def _write():
            if self.winfo_exists():
                append_textbox_line(self.console, f"{text}\n", tag=tag, max_lines=350)

        self._safe_after(_write)

    def start_campaign(self):
        if self.engine.is_running or (self._campaign_thread and self._campaign_thread.is_alive()):
            self.log("[!] আগের সেশন এখনো বন্ধ হচ্ছে, একটু অপেক্ষা করুন।", "yellow")
            return
        raw_links = self.links_box.get("1.0", "end").strip()
        links_list = [l.strip() for l in raw_links.split("\n") if l.strip()]
        comment_text = self.comment_entry.get().strip()
        if not comment_text:
            self.log("[!] কমেন্ট টেক্সট খালি রাখা যাবে না!", "red")
            return

        try:
            min_d = int(self.min_delay_entry.get().strip())
            max_d = int(self.max_delay_entry.get().strip())
            threads = int(self.threads_entry.get().strip())
            rotation = int(self.rotation_entry.get().strip())
            comments_per_id = int(self.comments_per_id_entry.get().strip())
            if min_d < 1 or max_d < min_d or threads < 1 or rotation < 1 or comments_per_id < 1:
                raise ValueError()
        except ValueError:
            self.log("[!] সঠিক সংখ্যাসূচক মান দিন (Min <= Max, >= 1)!", "red")
            return

        self.lbl_succ.configure(text="0")
        self.lbl_fail.configure(text="0")
        self.engine.is_running = True
        self.engine.resume()
        self.btn_start.configure(state="disabled", fg_color="#555555")
        self.btn_stop.configure(state="normal", fg_color="#da3633")
        self.btn_pause.configure(state="normal", text="⏸ Pause", fg_color="#b28f00")

        self._campaign_thread = threading.Thread(
            target=self._run_multithreaded_campaign,
            args=(
                links_list,
                comment_text,
                self.folder_opt.get(),
                self.pages_opt.get(),
                min_d,
                max_d,
                bool(self.background_chk.get()),
                threads,
                rotation,
                comments_per_id,
                bool(self.hijack_chk.get()),
            ),
            daemon=True,
        )
        self._campaign_thread.start()

    def toggle_pause(self):
        if self.engine.is_paused:
            self.engine.resume()
            self.btn_pause.configure(text="⏸ Pause", fg_color="#b28f00")
            self.log("[RESUMED] ক্যাম্পেইন পুনরায় চালু হয়েছে।", "cyan")
        else:
            self.engine.pause()
            self.btn_pause.configure(text="▶ Resume", fg_color="#0088cc")
            self.log("[PAUSED] ক্যাম্পেইন সাময়িকভাবে থামানো হয়েছে।", "yellow")

    def stop_campaign(self):
        self.engine.stop()
        self.log("[ABORTED] ক্যাম্পেইন বন্ধ করা হচ্ছে...", "red")
        self.btn_stop.configure(state="disabled")
        self.btn_pause.configure(state="disabled")

    def _reset_buttons(self):
        def _u():
            if self.winfo_exists():
                self.btn_start.configure(state="normal", fg_color="#2ea043")
                self.btn_stop.configure(state="disabled", fg_color="#da3633")
                self.btn_pause.configure(state="disabled", text="⏸ Pause")

        self._safe_after(_u)

    def _run_multithreaded_campaign(
        self,
        links_list,
        comment_text,
        folder,
        target_page,
        min_delay,
        max_delay,
        is_headless,
        max_threads,
        total_rotations,
        comments_per_unit,
        top_comment_hijack=False,
    ):
        accounts = profile_manager.load_accounts_by_folder(folder)
        all_pages = profile_manager.load_pages()
        if not accounts:
            self.log(f"⚠️ '{folder}' ফোল্ডারে কোনো অ্যাকাউন্ট পাওয়া যায়নি!", "red")
            self.engine.stop()
            self._reset_buttons()
            return

        succ_count, fail_count = 0, 0
        lock = threading.Lock()
        is_random_mode = len(links_list) == 0
        global_reel_links = list(links_list)
        link_fail_counts = {}
        active_in_flight = 0
        page_url_map = {
            (str(p.get("owner_id")), str(p.get("page_name"))): p.get("page_url", "")
            for p in all_pages
            if p.get("page_name")
        }

        def _refresh_links_box(remaining):
            if self.winfo_exists():
                self.links_box.delete("1.0", "end")
                self.links_box.insert("1.0", "\n".join(remaining))

        def _check_auto_stop_if_empty():
            if not is_random_mode and len(global_reel_links) == 0 and active_in_flight == 0:
                self.engine.stop()
                self.log("🛑 বক্সে আর কোনো লিংক না থাকায় টুলস স্বয়ংক্রিয়ভাবে বন্ধ করা হলো!", "yellow")
                return True
            return False

        def process_single_unit(account_data):
            nonlocal succ_count, fail_count, active_in_flight
            if not self.engine.is_running:
                return

            attempted_by_this_unit = set()
            if not is_random_mode:
                with lock:
                    if not any(c not in attempted_by_this_unit for c in global_reel_links):
                        _check_auto_stop_if_empty()
                        return

            aid = str(account_data.get("id"))
            acc_name = account_data.get("name", "User")
            proxy_cfg = format_proxy(account_data.get("proxy"))
            user_data_dir = os.path.abspath(f"./browser_sessions/{aid}")
            os.makedirs(user_data_dir, exist_ok=True)
            cleanup_profile_locks(user_data_dir)

            account_pages = ["Main Profile"]
            for pg in all_pages:
                if str(pg.get("owner_id")) == aid and pg.get("page_name") not in account_pages:
                    account_pages.append(pg.get("page_name"))

            if target_page != "All Pages":
                if target_page in account_pages:
                    account_pages = [target_page]
                else:
                    return

            new_loop = get_thread_event_loop()
            try:
                async def run_in_async():
                    nonlocal succ_count, fail_count, active_in_flight
                    browser_context = None
                    async with async_playwright() as p:
                        try:
                            if not is_random_mode:
                                while True:
                                    with lock:
                                        if global_reel_links:
                                            break
                                        if active_in_flight == 0:
                                            _check_auto_stop_if_empty()
                                            return
                                    if not self.engine.is_running:
                                        return
                                    await asyncio.sleep(0.5)

                            self.log(f"🚀 ব্রাউজার সেশন ওপেন হচ্ছে [ID: {aid} - {acc_name}]...", "cyan")
                            browser_context = await p.chromium.launch_persistent_context(
                                user_data_dir=user_data_dir,
                                headless=is_headless,
                                proxy=proxy_cfg,
                                user_agent=DEFAULT_USER_AGENT,
                                viewport={"width": 1280, "height": 720},
                                args=[
                                    "--disable-notifications",
                                    "--disable-blink-features=AutomationControlled",
                                    "--disable-infobars",
                                    "--no-sandbox",
                                    "--disable-dev-shm-usage",
                                ],
                            )
                            await browser_context.add_init_script(STEALTH_INIT_SCRIPT)

                            page = browser_context.pages[0] if browser_context.pages else await browser_context.new_page()

                            logged_in = await self.engine.ensure_logged_in(page, browser_context, account_data, self.log)
                            if not logged_in:
                                with lock:
                                    fail_count += 1
                                    self._safe_after(
                                        lambda v=fail_count: self.lbl_fail.configure(text=str(v))
                                        if self.winfo_exists()
                                        else None
                                    )
                                return

                            for page_name in account_pages:
                                if not self.engine.is_running or page.is_closed():
                                    break
                                if not is_random_mode:
                                    with lock:
                                        if not any(c not in attempted_by_this_unit for c in global_reel_links):
                                            break

                                switched = await self.engine.switch_to_facebook_page(
                                    page, page_name, page_url_map.get((aid, str(page_name)), ""), acc_name, self.log
                                )
                                if not switched and page_name != "Main Profile":
                                    continue

                                comments_done = 0
                                while comments_done < comments_per_unit and self.engine.is_running and not page.is_closed():
                                    await self.engine.wait_if_paused()
                                    if not self.engine.is_running or page.is_closed():
                                        break

                                    target_reel = ""
                                    popped_from_list = False
                                    with lock:
                                        for idx_l, candidate in enumerate(global_reel_links):
                                            if candidate not in attempted_by_this_unit:
                                                target_reel = global_reel_links.pop(idx_l)
                                                popped_from_list = True
                                                active_in_flight += 1
                                                self._safe_after(lambda r=list(global_reel_links): _refresh_links_box(r))
                                                break

                                    if not target_reel:
                                        if not is_random_mode:
                                            with lock:
                                                _check_auto_stop_if_empty()
                                            break
                                        target_reel = await self.engine.fetch_random_reel_url(page, self.log)
                                        if not target_reel:
                                            break

                                    attempted_by_this_unit.add(target_reel)
                                    success = False
                                    try:
                                        success = await self.engine.post_comment_on_reel(
                                            page,
                                            target_reel,
                                            comment_text,
                                            top_comment_hijack=top_comment_hijack,
                                            log_callback=self.log,
                                        )
                                    finally:
                                        with lock:
                                            if popped_from_list:
                                                active_in_flight = max(0, active_in_flight - 1)
                                            if success:
                                                succ_count += 1
                                                self._safe_after(
                                                    lambda v=succ_count: self.lbl_succ.configure(text=str(v))
                                                    if self.winfo_exists()
                                                    else None
                                                )
                                                self.log(f"✅ কমেন্ট সফল! [Unit: {acc_name}]", "green")
                                            else:
                                                if popped_from_list:
                                                    link_fail_counts[target_reel] = link_fail_counts.get(target_reel, 0) + 1
                                                    if len(accounts) > 1 and link_fail_counts[target_reel] < min(2, len(accounts)):
                                                        global_reel_links.append(target_reel)
                                                        self._safe_after(lambda r=list(global_reel_links): _refresh_links_box(r))
                                                fail_count += 1
                                                self._safe_after(
                                                    lambda v=fail_count: self.lbl_fail.configure(text=str(v))
                                                    if self.winfo_exists()
                                                    else None
                                                )
                                                self.log(f"❌ কমেন্ট ফেইল্ড! [Unit: {acc_name}]", "red")

                                            if not is_random_mode:
                                                _check_auto_stop_if_empty()

                                    comments_done += 1
                                    if comments_done < comments_per_unit and self.engine.is_running and not page.is_closed():
                                        wait_time = random.randint(min_delay, max_delay)
                                        self.log(f"⏳ পরবর্তী কমেন্টের জন্য {wait_time} সেকেন্ড বিরতি...", "yellow")
                                        for _ in range(wait_time):
                                            if not self.engine.is_running or page.is_closed():
                                                break
                                            await self.engine.wait_if_paused()
                                            await asyncio.sleep(1)
                        finally:
                            if browser_context:
                                try:
                                    await browser_context.close()
                                except Exception:
                                    pass

                new_loop.run_until_complete(run_in_async())
            except Exception as e:
                self.log(f"❌ [CRASH ERROR]: {e}", "red")
            finally:
                safely_close_loop(new_loop)

        try:
            for r in range(1, total_rotations + 1):
                if not self.engine.is_running:
                    break
                if not is_random_mode and not global_reel_links:
                    break

                self.log(f"🔄 রোটেশন সাইকেল [{r} / {total_rotations}] শুরু হচ্ছে...", "cyan")

                with ThreadPoolExecutor(max_workers=max_threads) as executor:
                    futures = [executor.submit(process_single_unit, acc) for acc in accounts if self.engine.is_running]
                    for f in as_completed(futures):
                        try:
                            f.result()
                        except Exception:
                            pass

                if not is_random_mode and not global_reel_links:
                    break
        finally:
            self.engine.stop()
            self._reset_buttons()
            self.log("🏁 রিলস অটো কমেন্ট ও হাইজ্যাক ক্যাম্পেইন সম্পূর্ণ হয়েছে!", "green")
            gc.collect()


def open_reels_commenter_popup(master_app):
    popup = FacebookReelsCommenterPopup(master=master_app)
    return popup


if __name__ == "__main__":
    ctk.set_appearance_mode("Dark")
    ctk.set_default_color_theme("blue")
    root = ctk.CTk()
    root.withdraw()
    popup = FacebookReelsCommenterPopup(master=root)
    popup.protocol("WM_DELETE_WINDOW", lambda: [popup._on_close(), root.destroy()])
    root.mainloop()