import os
import sys
import gc
import asyncio
import threading
import time
import random
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from tkinter import filedialog
from playwright.async_api import async_playwright
import customtkinter as ctk
import profile_manager
from login_bot import FacebookLoginBot
from utils import DEFAULT_USER_AGENT, STEALTH_INIT_SCRIPT, cleanup_profile_locks, format_proxy, append_textbox_line
from page_fetcher import fetch_real_pages_from_profile_async

try:
    from PIL import Image, ImageDraw
except ImportError:
    Image = None
    ImageDraw = None

DEFAULT_FEMALE_NAMES = [
    "Sarah Jenkins", "Emily Watson", "Nusrat Jahan", "Priya Sharma",
    "Jessica Miller", "Ayesha Siddiqua", "Ananya Roy", "Olivia Taylor",
    "Sophia Brown", "Mst Sumaiya Akter", "Tania Sultana", "Meera Sen",
]

DEFAULT_MALE_NAMES = [
    "Alex Turner", "David Miller", "Rahim Ahmed", "Rahul Roy",
    "Michael Smith", "Tanvir Hossain", "James Wilson", "Arjun Das",
    "Daniel Clark", "Imran Khan", "Subhajit Dey", "Robert Johnson",
]


class FacebookPageCreator:
    """মাল্টি-মেথড পেজ তৈরি, ফটো আপলোড ও রেট লিমিট ডিটেক্টর ইঞ্জিন"""

    def __init__(self, session_dir="browser_sessions"):
        self.session_dir = os.path.abspath(session_dir)
        self.is_running = True
        self.login_helper = FacebookLoginBot(base_profile_dir=self.session_dir)
        self.temp_img_dir = os.path.join(self.session_dir, "temp_images")
        os.makedirs(self.temp_img_dir, exist_ok=True)
        os.makedirs(self.session_dir, exist_ok=True)

    def stop(self):
        self.is_running = False

    def _generate_local_avatar(self, img_path):
        if Image is None:
            return None
        try:
            bg = (random.randint(30, 210), random.randint(30, 210), random.randint(30, 210))
            img = Image.new("RGB", (500, 500), bg)
            if ImageDraw is not None:
                draw = ImageDraw.Draw(img)
                accent = (random.randint(80, 255), random.randint(80, 255), random.randint(80, 255))
                draw.ellipse([100, 100, 400, 400], fill=accent)
            img.save(img_path, format="JPEG", quality=90)
            return img_path
        except Exception:
            return None

    def resolve_photo_file(self, photo_type="Auto AI Photo", custom_photo_path=""):
        """(file_path, is_temp) রিটার্ন করে যাতে কাস্টম পিক কখনোই ডিলিট না হয়"""
        low = photo_type.lower()
        if "no photo" in low or "ফটো ছাড়া" in photo_type:
            return None, False

        if "custom" in low or "নিজের পিক" in photo_type:
            if custom_photo_path and os.path.isfile(custom_photo_path.strip()):
                return custom_photo_path.strip(), False
            return None, False

        img_path = os.path.join(
            self.temp_img_dir, f"avatar_{int(time.time() * 1000)}_{random.randint(100, 999)}.jpg"
        )
        try:
            seed = random.randint(1000, 999999)
            urllib.request.urlretrieve(f"https://picsum.photos/seed/{seed}/500/500", img_path)
            if os.path.exists(img_path) and os.path.getsize(img_path) > 500:
                return img_path, True
        except Exception:
            pass

        local_fallback = self._generate_local_avatar(img_path)
        if local_fallback:
            return local_fallback, True
        return None, False

    async def check_rate_limit_or_error(self, page, log_callback=None):
        try:
            content = (await page.content()).lower()
            limit_phrases = [
                "you've created too many pages",
                "you are temporarily blocked",
                "try again later",
                "limit reached",
                "unable to create page",
                "أنشأت عددًا كبيرًا جدًا من الصفحات",
                "تم حظرك مؤقتًا",
                "আপনি অনেক বেশি পেজ তৈরি করেছেন",
            ]
            for phrase in limit_phrases:
                if phrase in content:
                    if log_callback:
                        log_callback(f"[!] রেট লিমিট বা স্প্যাম ব্লক ধরা পড়েছে: '{phrase}'", "error")
                    return True

            alert_box = page.locator('div[role="alert"], div[aria-label*="Error" i]')
            if await alert_box.count() > 0 and await alert_box.first.is_visible():
                err_text = await alert_box.first.inner_text()
                if any(x in err_text.lower() for x in ["too many", "limit", "block", "restricted"]):
                    if log_callback:
                        log_callback(f"[!] ফেসবুক রেট লিমিট অ্যালার্ট: {err_text[:80]}", "error")
                    return True
        except Exception:
            pass
        return False

    async def _find_category_target(self, page):
        """ফর্মের ভেতর থেকে যেকোনো উপায়ে Category ইনপুট বা লেবেল খুঁজে বের করে"""
        label_selectors = [
            'label:has-text("Category") input',
            'label:has-text("الفئة") input',
            'label:has-text("শ্রেণি") input',
            'label:has-text("বিভাগ") input',
            'input[aria-label*="Category" i]',
            'input[placeholder*="Category" i]',
            'input[aria-label*="الفئة" i]',
            'input[aria-label*="فئة" i]',
            'input[aria-label*="বিভাগ" i]',
            'input[aria-label*="শ্রেণি" i]',
            'label:has-text("Category")',
            'label:has-text("الفئة")',
            'label:has-text("বিভাগ")',
            'label:has-text("শ্রেণি")',
        ]
        for sel in label_selectors:
            try:
                loc = page.locator(sel)
                for i in range(await loc.count()):
                    el = loc.nth(i)
                    if await el.is_visible():
                        box = await el.bounding_box()
                        if box and box["y"] > 70:
                            return el
            except Exception:
                continue

        all_inputs = page.locator(
            'input:not([type="hidden"]):not([type="password"]):not([type="file"]):not([type="checkbox"]):not([type="radio"])'
        )
        form_inputs = []
        for i in range(await all_inputs.count()):
            el = all_inputs.nth(i)
            try:
                if not await el.is_visible():
                    continue
                aria = (await el.get_attribute("aria-label") or "").lower()
                placeholder = (await el.get_attribute("placeholder") or "").lower()
                if any(nav in aria or nav in placeholder for nav in ("search facebook", "بحث في فيسبوك", "facebook খুঁজুন")):
                    continue
                box = await el.bounding_box()
                if box and box["y"] > 70 and box["width"] > 10:
                    role = (await el.get_attribute("role") or "").lower()
                    t_attr = (await el.get_attribute("type") or "").lower()
                    form_inputs.append((el, role, t_attr))
            except Exception:
                continue

        for el, role, t_attr in form_inputs:
            if role == "combobox" or t_attr == "search":
                return el
        if len(form_inputs) >= 2:
            return form_inputs[1][0]
        return None

    async def _find_name_input(self, page):
        """Page Name ইনপুট খুঁজে বের করে"""
        name_selectors = [
            'label:has-text("Page name") input',
            'label:has-text("اسم الصفحة") input',
            'label:has-text("পেজের নাম") input',
            'input[aria-label*="Page name" i]',
            'input[placeholder*="Page name" i]',
            'input[aria-label*="اسم الصفحة" i]',
            'input[name="name"]',
        ]
        for sel in name_selectors:
            try:
                loc = page.locator(sel)
                for i in range(await loc.count()):
                    el = loc.nth(i)
                    if await el.is_visible():
                        box = await el.bounding_box()
                        if box and box["y"] > 70:
                            return el
            except Exception:
                continue

        all_inputs = page.locator('input[type="text"], input:not([type])')
        for i in range(await all_inputs.count()):
            el = all_inputs.nth(i)
            try:
                if not await el.is_visible():
                    continue
                aria = (await el.get_attribute("aria-label") or "").lower()
                if any(nav in aria for nav in ("search facebook", "بحث في فيسبوك", "facebook খুঁজুন")):
                    continue
                box = await el.bounding_box()
                if box and box["y"] > 70 and box["width"] > 100:
                    return el
            except Exception:
                continue
        return None

    async def _is_create_button_enabled(self, page):
        btn_selectors = [
            'div[aria-label="Create page" i][role="button"]',
            'div[aria-label="Create Page"][role="button"]',
            'button:has-text("Create page")',
            'button:has-text("Create Page")',
            'div[role="button"]:has-text("Create page")',
            'div[aria-label*="إنشاء صفحة" i][role="button"]',
            'div[role="button"]:has-text("إنشاء صفحة")',
            'div[aria-label*="পেজ তৈরি" i][role="button"]',
            'div[role="button"]:has-text("পেজ তৈরি")',
        ]
        for sel in btn_selectors:
            try:
                btns = page.locator(sel)
                for i in range(await btns.count()):
                    btn = btns.nth(i)
                    if await btn.is_visible():
                        if await btn.get_attribute("aria-disabled") != "true":
                            return True
            except Exception:
                continue
        return False

    async def _select_category(self, page, category, log_callback=None):
        """Category বক্সে ক্লিক ও টাইপ করে ড্রপডাউন থেকে ভ্যালিড অপশন নির্বাচন করে"""
        cat_target = await self._find_category_target(page)
        if not cat_target:
            if log_callback:
                log_callback("[!] Category বক্স খুঁজে পাওয়া যায়নি!", "warning")
            return False

        queries = [category]
        for fb_q in [
            "Video creator", "Digital creator", "Creator", "Blog",
            "منشئ فيديو", "منشئ محتوى رقمي", "مدونة",
            "ভিডিও ক্রিয়েটর", "ডিজিটাল ক্রিয়েটর", "a",
        ]:
            if fb_q.lower() != category.lower():
                queries.append(fb_q)

        option_selectors = (
            'div[role="listbox"] [role="option"], '
            'ul[role="listbox"] li, '
            'div[role="option"], '
            'div[role="listbox"] div[role="menuitem"], '
            'div[role="listbox"] div[role="button"], '
            'div[role="listbox"] div[tabindex="0"]'
        )

        clicked_any = False
        for q in queries:
            try:
                await cat_target.scroll_into_view_if_needed()
                await cat_target.click(force=True)
                await page.wait_for_timeout(400)
                await page.keyboard.press("Control+A")
                await page.keyboard.press("Backspace")
                await page.keyboard.type(q, delay=35)
                await page.wait_for_timeout(2500)

                opts = page.locator(option_selectors)
                opt_count = await opts.count()
                clicked_in_round = False
                for i in range(opt_count):
                    opt = opts.nth(i)
                    try:
                        if await opt.is_visible():
                            txt = (await opt.inner_text() or "").strip()
                            box = await opt.bounding_box()
                            if txt and box and box["y"] > 65 and box["height"] > 14:
                                await opt.click()
                                clicked_any = True
                                clicked_in_round = True
                                if log_callback:
                                    log_callback(f"[*] Category সিলেক্ট হয়েছে: {txt.splitlines()[0][:35]}", "info")
                                for _ in range(3):
                                    await page.wait_for_timeout(800)
                                    if await self._is_create_button_enabled(page):
                                        return True
                                break
                    except Exception:
                        continue

                if clicked_in_round:
                    return True

                await page.keyboard.press("ArrowDown")
                await page.wait_for_timeout(250)
                await page.keyboard.press("Enter")
                await page.wait_for_timeout(1200)
                if await self._is_create_button_enabled(page):
                    if log_callback:
                        log_callback(f"[*] Category সিলেক্ট হয়েছে ({q})", "info")
                    return True
            except Exception:
                continue

        if clicked_any:
            return True
        if log_callback:
            log_callback("[!] Category ড্রপডাউন নির্বাচন করা যায়নি!", "warning")
        return False

    async def _dismiss_blocking_popups(self, page, log_callback=None):
        """পেজ তৈরি বা সেটআপের সময় সামনে আসা যেকোনো নটিফিকেশন, মডাল বা ওভারলে ক্রস (X) / স্কিপ দিয়ে কেটে দেয়"""
        if not self.is_running or page.is_closed():
            return False

        dismissed_any = False
        direct_selectors = [
            'div[role="alertdialog"] div[aria-label="Close" i][role="button"]',
            'div[role="alertdialog"] button[aria-label="Close" i]',
            'div[role="alertdialog"] div[aria-label="Dismiss" i][role="button"]',
            'div[role="status"] div[aria-label="Close" i][role="button"]',
            'div[role="alert"] div[aria-label="Close" i][role="button"]',
            'div[aria-label="Hide notification" i][role="button"]',
            'div[aria-label="Dismiss notification" i][role="button"]',
            'button[data-cookiebanner="accept_button"]',
            'div[aria-label="Allow all cookies" i][role="button"]',
            'div[aria-label="Accept all" i][role="button"]',
        ]

        for _ in range(4):
            if not self.is_running or page.is_closed():
                break
            closed_this_round = False

            for sel in direct_selectors:
                try:
                    btns = page.locator(sel)
                    for i in range(await btns.count()):
                        btn = btns.nth(i)
                        if await btn.is_visible():
                            await btn.click(force=True, timeout=2500)
                            closed_this_round = True
                            dismissed_any = True
                            await asyncio.sleep(0.5)
                            break
                    if closed_this_round:
                        break
                except Exception:
                    continue

            if not closed_this_round:
                try:
                    js_closed = await page.evaluate(
                        """() => {
                            const dismissWords = [
                                'not now', 'maybe later', 'no thanks', 'dismiss', 'got it',
                                'skip', 'close', 'ok', 'এখন নয়', 'এড়িয়ে যান', 'বাদ দিন',
                                'বন্ধ করুন', 'ঠিক আছে', 'ليس الآن', 'تخطي', 'إغلاق', 'لاحقًا', 'تجاهل'
                            ];

                            const dialogs = Array.from(document.querySelectorAll('div[role="dialog"], div[role="alertdialog"]'));
                            for (const dlg of dialogs) {
                                const dRect = dlg.getBoundingClientRect();
                                if (dRect.width < 80 || dRect.height < 50) continue;

                                const isCreationOrUpload = dlg.querySelector(
                                    'input[type="file"], input[name="name"], input[aria-label*="Page name" i], textarea'
                                );
                                if (isCreationOrUpload) continue;

                                const btns = Array.from(dlg.querySelectorAll('div[role="button"], button, a[role="button"]'));
                                for (const b of btns) {
                                    const r = b.getBoundingClientRect();
                                    if (r.width === 0 || r.height === 0) continue;
                                    const lbl = (b.getAttribute('aria-label') || '').toLowerCase();
                                    const txt = (b.innerText || '').trim().toLowerCase();
                                    if (
                                        dismissWords.some(w => txt === w || lbl === w || lbl.includes('close') || lbl.includes('dismiss') || lbl.includes('إغلاق') || lbl.includes('বন্ধ'))
                                    ) {
                                        b.click();
                                        return true;
                                    }
                                }
                                for (const b of btns) {
                                    const r = b.getBoundingClientRect();
                                    if (
                                        r.width > 12 && r.width <= 58 &&
                                        r.height > 12 && r.height <= 58 &&
                                        r.top >= dRect.top - 5 && r.top <= dRect.top + 90 &&
                                        b.querySelector('svg')
                                    ) {
                                        b.click();
                                        return true;
                                    }
                                }
                            }

                            const allBtns = Array.from(document.querySelectorAll('div[role="button"], button, span[role="button"], a[role="button"], [tabindex="0"][aria-label]'));
                            for (const b of allBtns) {
                                const r = b.getBoundingClientRect();
                                if (r.width === 0 || r.height === 0 || r.top <= 80) continue;
                                const lbl = (b.getAttribute('aria-label') || '').toLowerCase();
                                const txt = (b.innerText || '').trim().toLowerCase();
                                const inToast = !!b.closest('[role="alert"], [role="status"], [role="region"], [role="complementary"], [data-visualcompletion="ignore-dynamic"]');

                                if (
                                    (lbl.includes('close') || lbl.includes('dismiss') || lbl.includes('hide notification') || lbl.includes('إغلاق') || lbl.includes('বন্ধ')) &&
                                    r.width <= 60 && r.height <= 60
                                ) {
                                    b.click();
                                    return true;
                                }
                                if (inToast && dismissWords.some(w => txt === w || lbl === w)) {
                                    b.click();
                                    return true;
                                }
                            }
                            return false;
                        }"""
                    )
                    if js_closed:
                        closed_this_round = True
                        dismissed_any = True
                        await asyncio.sleep(0.6)
                except Exception:
                    pass

            if not closed_this_round:
                try:
                    has_blocking_dialog = await page.evaluate(
                        """() => {
                            const dialogs = Array.from(document.querySelectorAll('div[role="dialog"], div[role="alertdialog"]'));
                            return dialogs.some(d => {
                                const r = d.getBoundingClientRect();
                                if (r.width <= 180 || r.height <= 120) return false;
                                return !d.querySelector('input[type="file"], input[name="name"], input[aria-label*="Page name" i], textarea');
                            });
                        }"""
                    )
                    if has_blocking_dialog:
                        await page.keyboard.press("Escape")
                        closed_this_round = True
                        dismissed_any = True
                        await asyncio.sleep(0.6)
                except Exception:
                    pass

            if not closed_this_round:
                break

        if dismissed_any and log_callback:
            log_callback("🧹 সামনের নটিফিকেশন/পপ-আপ কেটে দিয়ে সামনে আগানো হচ্ছে...", "info")
        return dismissed_any

    async def _click_create_page_button(self, page, log_callback=None):
        """Create Page বাটন সক্রিয় হওয়া পর্যন্ত অপেক্ষা করে ক্লিক করে"""
        await self._dismiss_blocking_popups(page, log_callback)
        for _ in range(6):
            if await self._is_create_button_enabled(page):
                break
            await self._dismiss_blocking_popups(page)
            await page.wait_for_timeout(800)

        btn_selectors = [
            'div[aria-label="Create page" i][role="button"]',
            'div[aria-label="Create Page"][role="button"]',
            'button:has-text("Create page")',
            'button:has-text("Create Page")',
            'div[role="button"]:has-text("Create page")',
            'div[aria-label*="إنشاء صفحة" i][role="button"]',
            'div[role="button"]:has-text("إنشاء صفحة")',
            'button:has-text("إنشاء صفحة")',
            'div[aria-label*="পেজ তৈরি" i][role="button"]',
            'div[role="button"]:has-text("পেজ তৈরি")',
            'button:has-text("পেজ তৈরি")',
        ]
        for attempt in range(2):
            for sel in btn_selectors:
                try:
                    btns = page.locator(sel)
                    for i in range(await btns.count()):
                        btn = btns.nth(i)
                        if await btn.is_visible():
                            if await btn.get_attribute("aria-disabled") == "true":
                                continue
                            await btn.scroll_into_view_if_needed()
                            await btn.click(timeout=5000, force=(attempt == 1))
                            return True
                except Exception:
                    await self._dismiss_blocking_popups(page, log_callback)
                    continue

            try:
                all_btns = page.locator('div[role="button"], button')
                for i in range(await all_btns.count()):
                    btn = all_btns.nth(i)
                    if not await btn.is_visible():
                        continue
                    if await btn.get_attribute("aria-disabled") == "true":
                        continue
                    box = await btn.bounding_box()
                    if box and (box["x"] < 520 or box["x"] > 800) and box["y"] > 300 and box["width"] > 140 and box["height"] >= 30:
                        await btn.scroll_into_view_if_needed()
                        await btn.click(timeout=5000, force=(attempt == 1))
                        return True
            except Exception:
                await self._dismiss_blocking_popups(page, log_callback)

        if log_callback:
            log_callback("[!] Create Page বাটন সক্রিয় (enabled) হয়নি—Category বা Name চেক করুন।", "error")
        return False

    async def _wait_for_wizard_ready(self, page, log_callback=None):
        """Create Page ক্লিক করার পর Next / Skip / Done / File ইনপুট আসা পর্যন্ত অপেক্ষা করে"""
        wizard_markers = (
            'input[type="file"], '
            'div[aria-label="Next" i], button:has-text("Next"), div[role="button"]:has-text("Next"), '
            'div[aria-label="Skip" i], div[role="button"]:has-text("Skip"), '
            'div[aria-label="Done" i], div[role="button"]:has-text("Done"), '
            'div[role="button"]:has-text("التالي"), div[role="button"]:has-text("تخطي"), div[role="button"]:has-text("تم"), '
            'div[role="button"]:has-text("পরবর্তী"), div[role="button"]:has-text("এড়িয়ে যান"), div[role="button"]:has-text("সম্পন্ন")'
        )
        for _ in range(12):
            if not self.is_running or page.is_closed():
                return False
            await self._dismiss_blocking_popups(page, log_callback)
            try:
                if await page.locator(wizard_markers).count() > 0:
                    return True
            except Exception:
                pass
            await page.wait_for_timeout(1000)
        return False

    async def _upload_photo_and_finish_wizard(self, page, account_id, photo_file, log_callback=None):
        """Create Page-এর পরের ধাপগুলোতে (Next/Skip/Done) নটিফিকেশন কেটে পিক আপলোড ও সেটআপ সম্পন্ন করে"""
        await self._wait_for_wizard_ready(page, log_callback)

        photo_uploaded = False
        next_done_selectors = [
            'div[aria-label="Next" i][role="button"]',
            'button:has-text("Next")',
            'div[role="button"]:has-text("Next")',
            'div[aria-label="Skip" i][role="button"]',
            'button:has-text("Skip")',
            'div[role="button"]:has-text("Skip")',
            'div[aria-label="Done" i][role="button"]',
            'button:has-text("Done")',
            'div[role="button"]:has-text("Done")',
            'div[role="button"]:has-text("التالي")',
            'div[role="button"]:has-text("تخطي")',
            'div[role="button"]:has-text("تم")',
            'div[role="button"]:has-text("পরবর্তী")',
            'div[role="button"]:has-text("এড়িয়ে যান")',
            'div[role="button"]:has-text("সম্পন্ন")',
        ]

        for _ in range(10):
            if not self.is_running or page.is_closed():
                break

            cleared_popup = await self._dismiss_blocking_popups(page, log_callback)

            if photo_file and not photo_uploaded and os.path.exists(photo_file):
                try:
                    file_inputs = page.locator('input[type="file"]')
                    if await file_inputs.count() > 0:
                        if log_callback:
                            log_callback(f"[*] প্রোফাইল পিকচার আপলোড হচ্ছে ({account_id})...", "warning")
                        await file_inputs.first.set_input_files(photo_file)
                        photo_uploaded = True
                        await page.wait_for_timeout(5000)
                        if log_callback:
                            log_callback(f"[+] প্রোফাইল পিকচার আপলোড হয়েছে ({account_id})!", "success")
                except Exception as img_err:
                    if log_callback:
                        log_callback(f"[!] ফটো আপলোড সতর্কতা: {img_err}", "warning")
                    await self._dismiss_blocking_popups(page, log_callback)

            clicked_step = False
            for sel in next_done_selectors:
                try:
                    btns = page.locator(sel)
                    for i in range(await btns.count()):
                        btn = btns.nth(i)
                        if await btn.is_visible():
                            if await btn.get_attribute("aria-disabled") == "true":
                                continue
                            box = await btn.bounding_box()
                            if box and box["y"] > 65:
                                await btn.scroll_into_view_if_needed()
                                try:
                                    await btn.click(timeout=5000)
                                except Exception:
                                    await self._dismiss_blocking_popups(page, log_callback)
                                    await btn.click(force=True, timeout=5000)
                                clicked_step = True
                                await page.wait_for_timeout(3000)
                                await self._dismiss_blocking_popups(page, log_callback)
                                break
                    if clicked_step:
                        break
                except Exception:
                    continue

            if not clicked_step:
                await page.wait_for_timeout(1500)
                cleared_again = await self._dismiss_blocking_popups(page, log_callback)
                if cleared_popup or cleared_again:
                    continue
                if photo_file and not photo_uploaded and await page.locator('input[type="file"]').count() > 0:
                    continue
                break

        if photo_file and not photo_uploaded and os.path.exists(photo_file):
            try:
                await self._dismiss_blocking_popups(page, log_callback)
                file_inputs = page.locator('input[type="file"]')
                if await file_inputs.count() > 0:
                    await file_inputs.first.set_input_files(photo_file)
                    await page.wait_for_timeout(5000)
                    if log_callback:
                        log_callback(f"[+] প্রোফাইল পিকচার সেট হয়েছে ({account_id})!", "success")
            except Exception:
                pass
        await self._dismiss_blocking_popups(page, log_callback)

    async def _ensure_personal_profile_mode(self, page, context, account_data=None, log_callback=None):
        """পেইজ সুইচ করা থাকলে পেইজ বানানোর আগে অটোমেটিক মূল পার্সোনাল প্রোফাইলে সুইচ করে"""
        if not self.is_running or page.is_closed():
            return False
        account_data = account_data or {}
        acc_name = (account_data.get("name") or "").strip()

        async def _has_i_user():
            try:
                cks = await context.cookies()
                return any(c.get("name") == "i_user" and str(c.get("value", "")).strip() for c in cks)
            except Exception:
                return False

        async def _click_inline_switch_prompt():
            """পেইজ ক্রিয়েশন বা হোমে 'Switch to personal profile' বাটন দেখালে ক্লিক করে"""
            try:
                prompt_match = await page.evaluate(
                    """() => {
                        const bodyTxt = (document.body && document.body.innerText || '').toLowerCase();
                        const cues = [
                            'switch to your personal profile',
                            'switch to your profile',
                            'switch into your personal profile',
                            'create a page from your personal',
                            'পার্সোনাল প্রোফাইলে সুইচ',
                            'প্রোফাইলে সুইচ করুন',
                            'التبديل إلى ملفك الشخصي'
                        ];
                        if (!cues.some(c => bodyTxt.includes(c))) return false;
                        const btns = Array.from(document.querySelectorAll('div[role="button"], button, a[role="button"]'));
                        for (const b of btns) {
                            const r = b.getBoundingClientRect();
                            if (r.width < 50 || r.height < 24 || r.top < 60) continue;
                            const txt = (b.innerText || '').trim().toLowerCase();
                            const lbl = (b.getAttribute('aria-label') || '').toLowerCase();
                            if (txt === 'switch' || txt.includes('switch to') || txt.includes('switch into') ||
                                txt.includes('সুইচ') || txt.includes('تبديل') || lbl.includes('switch')) {
                                b.click();
                                return true;
                            }
                        }
                        return false;
                    }"""
                )
                if prompt_match:
                    await asyncio.sleep(2.5)
                    await self._confirm_profile_switch_dialog(page)
                    return True
            except Exception:
                pass
            return False

        try:
            in_page_mode = await _has_i_user()
            prompt_clicked = await _click_inline_switch_prompt()
            if prompt_clicked:
                await asyncio.sleep(2.0)
                in_page_mode = await _has_i_user()
                if not in_page_mode:
                    if log_callback:
                        log_callback("🔄 পেজ মোড থেকে অটোমেটিক মূল প্রোফাইলে সুইচ সম্পন্ন হয়েছে!", "success")
                    return True

            if not in_page_mode:
                return True

            if log_callback:
                log_callback("🔄 অ্যাকাউন্টটি পেজ সুইচ মোডে আছে — পেজ তৈরির আগে মেইন প্রোফাইলে সুইচ করা হচ্ছে...", "info")

            await page.goto("https://www.facebook.com/", wait_until="domcontentloaded", timeout=35000)
            await asyncio.sleep(2.2)
            await self._dismiss_blocking_popups(page, log_callback)

            if await _click_inline_switch_prompt():
                if not await _has_i_user():
                    if log_callback:
                        log_callback("✅ মেইন প্রোফাইলে সুইচ সম্পন্ন হয়েছে!", "success")
                    return True

            # প্রোফাইল অবতার মেনু ওপেন করে পার্সোনাল প্রোফাইলে সুইচ করা
            opened = False
            for menu_sel in [
                'div[aria-label="Your profile" i][role="button"]',
                'div[aria-label*="Your profile" i]',
                'div[aria-label="Account" i][role="button"]',
                'div[aria-label*="আপনার প্রোফাইল" i]',
                'div[aria-label*="অ্যাকাউন্ট" i]',
                'div[aria-label*="ملفك الشخصي" i]',
                'svg[aria-label="Your profile" i]',
            ]:
                mb = page.locator(menu_sel).first
                if await mb.count() > 0 and await mb.is_visible():
                    await mb.click(force=True, timeout=3000)
                    opened = True
                    await asyncio.sleep(1.5)
                    break

            if not opened:
                opened = await page.evaluate(
                    """() => {
                        const banner = document.querySelector('[role="banner"]') || document.body;
                        const btns = Array.from(banner.querySelectorAll('div[role="button"], a[role="button"]'));
                        const w = window.innerWidth;
                        const cands = [];
                        for (const b of btns) {
                            const r = b.getBoundingClientRect();
                            if (r.top > 75 || r.width < 28 || r.width > 64 || r.height < 28 || r.height > 64) continue;
                            if (!b.querySelector('image, img, svg')) continue;
                            if (r.right > w - 120 || r.left < 120) {
                                cands.push({ b, rightDist: Math.abs(w - r.right), leftDist: r.left, hasImg: !!b.querySelector('image, img') });
                            }
                        }
                        cands.sort((a, b) => (b.hasImg - a.hasImg) || Math.min(a.rightDist, a.leftDist) - Math.min(b.rightDist, b.leftDist));
                        if (cands.length > 0) { cands[0].b.click(); return true; }
                        return false;
                    }"""
                )
                if opened:
                    await asyncio.sleep(1.5)

            if opened:
                dialog_scope = page.locator('div[role="dialog"], div[role="menu"]')
                sw_candidates = [
                    dialog_scope.locator('div[aria-label*="Switch to" i]').first,
                    dialog_scope.locator('div[aria-label*="Switch into" i]').first,
                    dialog_scope.locator('div[aria-label*="সুইচ" i]').first,
                    dialog_scope.locator('div[aria-label*="تبديل" i]').first,
                ]
                if acc_name and not acc_name.lower().startswith("profile-"):
                    sw_candidates.append(dialog_scope.get_by_text(acc_name, exact=True).first)

                switched_ui = False
                for sb in sw_candidates:
                    try:
                        if await sb.count() > 0 and await sb.is_visible():
                            await sb.click(force=True, timeout=3500)
                            await asyncio.sleep(2.5)
                            await self._confirm_profile_switch_dialog(page)
                            switched_ui = True
                            break
                    except Exception:
                        continue

                if not switched_ui:
                    # "See all profiles" খুলে মূল প্রোফাইল বা প্রথম অ-অ্যাক্টিভ প্রোফাইল নির্বাচন করা
                    for sa_sel in [
                        'div[role="button"]:has-text("See all profiles")',
                        'span:has-text("See all profiles")',
                        'div[role="button"]:has-text("সব প্রোফাইল দেখুন")',
                        'div[role="button"]:has-text("সবগুলো প্রোফাইল দেখুন")',
                        'div[role="button"]:has-text("عرض كل الملفات")',
                    ]:
                        sa = dialog_scope.locator(sa_sel).first
                        if await sa.count() > 0 and await sa.is_visible():
                            await sa.click(force=True, timeout=3000)
                            await asyncio.sleep(1.5)
                            break

                    clicked_prof = await page.evaluate(
                        """(accName) => {
                            const dlg = document.querySelector('div[role="dialog"], div[role="menu"]');
                            if (!dlg) return false;
                            const lowAcc = (accName || '').toLowerCase().trim();
                            const items = Array.from(dlg.querySelectorAll('div[role="button"], div[role="menuitem"], a[role="link"]'));
                            if (lowAcc && !lowAcc.startsWith('profile-')) {
                                for (const it of items) {
                                    const t = (it.innerText || '').trim().toLowerCase();
                                    if (t === lowAcc || t.startsWith(lowAcc + '\\n')) {
                                        it.click();
                                        return true;
                                    }
                                }
                            }
                            for (const it of items) {
                                const lbl = (it.getAttribute('aria-label') || '').toLowerCase();
                                const txt = (it.innerText || '').toLowerCase();
                                if (lbl.includes('switch to') || txt.includes('switch to')) {
                                    it.click();
                                    return true;
                                }
                            }
                            return false;
                        }""",
                        acc_name,
                    )
                    if clicked_prof:
                        await asyncio.sleep(2.5)
                        await self._confirm_profile_switch_dialog(page)

            if await _has_i_user():
                # UI সুইচ ব্যর্থ হলে i_user কুকি পরিষ্কার করে পার্সোনাল প্রোফাইল মোড পুনরুদ্ধার করা
                try:
                    all_cks = await context.cookies()
                    non_page_cks = [c for c in all_cks if c.get("name") != "i_user"]
                    await context.clear_cookies()
                    if non_page_cks:
                        await context.add_cookies(non_page_cks)
                    await page.goto("https://www.facebook.com/", wait_until="domcontentloaded", timeout=35000)
                    await asyncio.sleep(2.5)
                except Exception:
                    pass

            if not await _has_i_user():
                if log_callback:
                    log_callback("✅ পেজ থেকে মূল পার্সোনাল প্রোফাইলে সুইচ সম্পন্ন হয়েছে!", "success")
                return True
        except Exception as e:
            if log_callback:
                log_callback(f"⚠️ প্রোফাইলে ফিরে আসার সতর্কতা: {e}", "warning")
        return not await _has_i_user()

    async def _confirm_profile_switch_dialog(self, page):
        for sel in [
            'div[role="dialog"] div[role="button"]:has-text("Switch")',
            'div[role="dialog"] button:has-text("Switch")',
            'div[role="dialog"] div[aria-label="Switch" i]',
            'div[role="dialog"] div[role="button"]:has-text("সুইচ")',
            'div[role="dialog"] div[role="button"]:has-text("تبديل")',
        ]:
            try:
                btn = page.locator(sel).first
                if await btn.count() > 0 and await btn.is_visible():
                    await btn.click(force=True, timeout=3500)
                    await asyncio.sleep(3.0)
                    return True
            except Exception:
                continue
        return False

    async def execute_method_1(self, page, page_name, category, bio, log_callback=None):
        await page.goto("https://www.facebook.com/pages/creation/", wait_until="domcontentloaded", timeout=50000)
        try:
            await page.wait_for_selector("input", timeout=15000)
        except Exception:
            pass
        await page.wait_for_timeout(2500)
        await self._dismiss_blocking_popups(page, log_callback)
        await self._ensure_personal_profile_mode(page, page.context, log_callback=log_callback)
        if "pages/creation" not in (page.url or "").lower():
            await page.goto("https://www.facebook.com/pages/creation/", wait_until="domcontentloaded", timeout=50000)
            await page.wait_for_timeout(2500)
            await self._dismiss_blocking_popups(page, log_callback)

        if await self.check_rate_limit_or_error(page, log_callback):
            raise Exception("RateLimitReached")

        name_input = await self._find_name_input(page)
        if not name_input:
            await self._dismiss_blocking_popups(page, log_callback)
            name_input = await self._find_name_input(page)
        if not name_input:
            raise Exception("PageNameInputNotFound")

        await name_input.click()
        await page.wait_for_timeout(200)
        await page.keyboard.press("Control+A")
        await page.keyboard.press("Backspace")
        await page.keyboard.type(page_name, delay=30)
        await page.keyboard.press("Tab")
        await page.wait_for_timeout(800)

        await self._dismiss_blocking_popups(page, log_callback)
        await self._select_category(page, category, log_callback)

        if bio:
            try:
                textareas = page.locator("textarea")
                for i in range(await textareas.count()):
                    ta = textareas.nth(i)
                    if await ta.is_visible():
                        box = await ta.bounding_box()
                        if box and box["y"] > 65:
                            await ta.click()
                            await ta.fill(bio)
                            await page.wait_for_timeout(600)
                            break
            except Exception:
                pass

        if await self.check_rate_limit_or_error(page, log_callback):
            raise Exception("RateLimitReached")

        clicked = await self._click_create_page_button(page, log_callback)
        if not clicked:
            raise Exception("CreateButtonDisabledOrNotFound")

        await page.wait_for_timeout(3000)
        await self._dismiss_blocking_popups(page, log_callback)
        if await self.check_rate_limit_or_error(page, log_callback):
            raise Exception("RateLimitReached")
        return True

    async def execute_method_2(self, page, page_name, category, bio, log_callback=None):
        await page.goto("https://m.facebook.com/pages/creation/", wait_until="domcontentloaded", timeout=50000)
        try:
            await page.wait_for_selector("input", timeout=15000)
        except Exception:
            pass
        await page.wait_for_timeout(2500)
        await self._dismiss_blocking_popups(page, log_callback)
        await self._ensure_personal_profile_mode(page, page.context, log_callback=log_callback)
        if "pages/creation" not in (page.url or "").lower():
            await page.goto("https://m.facebook.com/pages/creation/", wait_until="domcontentloaded", timeout=50000)
            await page.wait_for_timeout(2500)
            await self._dismiss_blocking_popups(page, log_callback)

        if await self.check_rate_limit_or_error(page, log_callback):
            raise Exception("RateLimitReached")

        name_input = await self._find_name_input(page)
        if not name_input:
            await self._dismiss_blocking_popups(page, log_callback)
            name_input = await self._find_name_input(page)
        if name_input and await name_input.is_visible():
            await name_input.click()
            await page.keyboard.press("Control+A")
            await page.keyboard.press("Backspace")
            await page.keyboard.type(page_name, delay=30)
            await page.keyboard.press("Tab")
            await page.wait_for_timeout(800)

            await self._dismiss_blocking_popups(page, log_callback)
            await self._select_category(page, category, log_callback)

            if bio:
                try:
                    ta = page.locator("textarea").first
                    if await ta.count() > 0 and await ta.is_visible():
                        await ta.click()
                        await ta.fill(bio)
                except Exception:
                    pass

            if await self._click_create_page_button(page, log_callback):
                await page.wait_for_timeout(3000)
                await self._dismiss_blocking_popups(page, log_callback)
                if await self.check_rate_limit_or_error(page, log_callback):
                    raise Exception("RateLimitReached")
                return True

            sub_btn = page.locator('button[type="submit"], input[type="submit"]').first
            if await sub_btn.count() > 0 and await sub_btn.is_visible() and await sub_btn.is_enabled():
                await sub_btn.click()
                await page.wait_for_timeout(3500)
                await self._dismiss_blocking_popups(page, log_callback)
                if await self.check_rate_limit_or_error(page, log_callback):
                    raise Exception("RateLimitReached")
                return True
        return False

    async def create_page(
        self,
        account_id,
        page_name=None,
        category="Video Creator",
        bio="Welcome to my official page",
        photo_type="Auto AI Photo",
        custom_photo_path="",
        gender="Female",
        method_choice="Method 1 (Standard)",
        cookies=None,
        proxy=None,
        account_data=None,
        headless=False,
        log_callback=None,
    ):
        user_data_path = os.path.abspath(os.path.join(self.session_dir, str(account_id)))
        os.makedirs(user_data_path, exist_ok=True)
        cleanup_profile_locks(user_data_path)

        if not page_name:
            is_male = "male" in gender.lower() and "female" not in gender.lower()
            page_name = random.choice(DEFAULT_MALE_NAMES if is_male else DEFAULT_FEMALE_NAMES)

        acc_payload = dict(account_data or {})
        acc_payload.setdefault("id", str(account_id))
        if cookies:
            acc_payload["cookies"] = cookies

        should_fetch_after_close = False
        result_val = False
        photo_file, is_temp_photo = self.resolve_photo_file(photo_type, custom_photo_path)

        async with async_playwright() as p:
            context_options = {
                "user_data_dir": user_data_path,
                "headless": headless,
                "user_agent": DEFAULT_USER_AGENT,
                "args": [
                    "--disable-blink-features=AutomationControlled",
                    "--disable-notifications",
                    "--disable-infobars",
                    "--no-sandbox",
                    "--disable-dev-shm-usage",
                ],
                "viewport": {"width": 1366, "height": 768},
            }
            proxy_cfg = format_proxy(proxy)
            if proxy_cfg:
                context_options["proxy"] = proxy_cfg

            context = None
            try:
                context = await p.chromium.launch_persistent_context(**context_options)
                await context.add_init_script(STEALTH_INIT_SCRIPT)

                page = context.pages[0] if context.pages else await context.new_page()
                if log_callback:
                    log_callback(f"[*] অ্যাকাউন্ট {account_id}: লগইন সেশন ভেরিফাই করা হচ্ছে...", "info")

                ok, state = await self.login_helper.ensure_authenticated(
                    page, context, acc_payload, log_callback=log_callback
                )
                if not ok:
                    if log_callback:
                        log_callback(
                            f"[!] অ্যাকাউন্ট {account_id} লগইন ব্যর্থ ({state})! Dead-Issues এ সরানো হয়েছে।",
                            "error",
                        )
                    return False

                if not self.is_running:
                    return False

                await self._ensure_personal_profile_mode(page, context, acc_payload, log_callback)

                if log_callback:
                    log_callback(f"[*] সেশন ভ্যালিড! '{page_name}' পেজ ক্রিয়েশন শুরু হচ্ছে ({account_id})...", "success")

                if "Method 1" in method_choice:
                    try:
                        success = await self.execute_method_1(page, page_name, category, bio, log_callback)
                    except Exception as ex:
                        if "RateLimitReached" in str(ex):
                            raise
                        if not self.is_running or page.is_closed():
                            return False
                        if log_callback:
                            log_callback(f"[!] মেথড ১ ফেইল ({ex}), মেথড ২ ট্রাই করা হচ্ছে...", "warning")
                        success = await self.execute_method_2(page, page_name, category, bio, log_callback)
                else:
                    success = await self.execute_method_2(page, page_name, category, bio, log_callback)

                if success:
                    if log_callback:
                        log_callback(f"[+] '{page_name}' পেজ তৈরি সফল (ID: {account_id})!", "success")

                    await self._upload_photo_and_finish_wizard(page, account_id, photo_file, log_callback)

                    created_url = page.url if "pages/creation" not in page.url.lower() else ""
                    profile_manager.add_or_update_page(
                        page_name,
                        f"created_{int(time.time()) % 100000}",
                        account_id,
                        category,
                        page_url=created_url,
                    )

                    should_fetch_after_close = True
                    result_val = True

            except Exception as e:
                if "RateLimitReached" in str(e):
                    if log_callback:
                        log_callback(f"⏭️ রেট লিমিটের কারণে অ্যাকাউন্ট {account_id} স্কিপ করা হলো।", "error")
                    return "RateLimit"
                if log_callback:
                    log_callback(f"[!] ক্রিয়েশন এক্সেপশন ({account_id}): {e}", "error")
                return False
            finally:
                if is_temp_photo and photo_file and os.path.exists(photo_file):
                    try:
                        os.remove(photo_file)
                    except Exception:
                        pass
                if context:
                    try:
                        await context.close()
                    except Exception:
                        pass

        if should_fetch_after_close and self.is_running:
            try:
                latest_accs = {str(a.get("id")): a for a in profile_manager.load_accounts()}
                fresh_cookies = latest_accs.get(str(account_id), {}).get("cookies", "") or acc_payload.get("cookies", "")
                await fetch_real_pages_from_profile_async(
                    account_id, cookies_str=fresh_cookies, proxy=proxy, log_callback=log_callback
                )
            except Exception:
                pass
        return result_val


class FacebookProfileUpdater:
    """main.py থেকে Page Creator & Profile Updater পপ-আপ চালু করার ক্লাস"""

    def __init__(self, session_dir="browser_sessions"):
        self.creator = FacebookPageCreator(session_dir=session_dir)

    def open_studio_popup(self, master=None, selected_accounts=None, initial_folder="All"):
        popup = FacebookPageCreatorPopup(
            master=master,
            selected_accounts=selected_accounts,
            initial_folder=initial_folder,
            session_dir=self.creator.session_dir,
        )
        return popup


class FacebookPageCreatorPopup(ctk.CTkToplevel):
    """ফোল্ডার সিলেকশন, কাস্টম পিকচার ও মাল্টি-থ্রেডেড ডার্ক UI পেজ ক্রিয়েটর পপ-আপ"""

    def __init__(self, master=None, selected_accounts=None, initial_folder="All", session_dir="browser_sessions"):
        super().__init__(master)
        self.engine = FacebookPageCreator(session_dir=session_dir)
        self.is_running = False
        self._campaign_thread = None
        self.selected_accounts = selected_accounts or []
        self.initial_folder = initial_folder or "All"

        self.title("⚡ Facebook Bulk Page Creator & Profile Updater Studio Pro")
        self.geometry("880x730")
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
        self.is_running = False
        self.engine.stop()
        self.destroy()

    def _setup_ui(self):
        self.main_container = ctk.CTkFrame(
            self, fg_color="#121526", border_color="#ff2a6d", border_width=2, corner_radius=12
        )
        self.main_container.pack(fill="both", expand=True, padx=4, pady=4)

        header = ctk.CTkFrame(self.main_container, fg_color="transparent")
        header.pack(fill="x", padx=15, pady=(10, 6))
        ctk.CTkLabel(
            header,
            text="⚡ Facebook Bulk Page Creator Studio Pro (Folder + Custom Pic + Multi-Method)",
            font=ctk.CTkFont(size=14, weight="bold"),
            text_color="#ffffff",
        ).pack(side="left")

        sync_frame = ctk.CTkFrame(self.main_container, fg_color="transparent")
        sync_frame.pack(fill="x", padx=15, pady=4)

        ctk.CTkLabel(sync_frame, text="📁 Folder:", text_color="#00ffcc", font=ctk.CTkFont(size=11, weight="bold")).pack(
            side="left", padx=(0, 4)
        )
        folders = ["All"] + profile_manager.get_all_folders()
        self.folder_opt = ctk.CTkOptionMenu(
            sync_frame,
            values=folders,
            width=130,
            height=28,
            fg_color="#1a1e36",
            text_color="#00ffcc",
            command=self.on_folder_selected,
        )
        self.folder_opt.set(self.initial_folder if self.initial_folder in folders else "All")
        self.folder_opt.pack(side="left", padx=(0, 8))

        default_acc_text = ", ".join(map(str, self.selected_accounts)) if self.selected_accounts else ""
        self.account_entry = ctk.CTkEntry(
            sync_frame,
            width=260,
            height=28,
            fg_color="#1a1e36",
            text_color="#00e5ff",
            font=ctk.CTkFont(size=12, weight="bold"),
        )
        self.account_entry.insert(0, default_acc_text)
        self.account_entry.pack(side="left", padx=(0, 6))

        ctk.CTkButton(
            sync_frame,
            text="🔄 Auto Sync DB",
            width=105,
            height=28,
            fg_color="#1f274a",
            text_color="#00e5ff",
            command=self.sync_db_accounts,
        ).pack(side="left", padx=3)
        self.lbl_profile_badge = ctk.CTkLabel(
            sync_frame,
            text=f"👥 {len(self.selected_accounts)} Profiles",
            fg_color="#2b1a3d",
            text_color="#d680ff",
            corner_radius=6,
            padx=8,
            height=28,
        )
        self.lbl_profile_badge.pack(side="right", padx=3)

        cfg = ctk.CTkFrame(self.main_container, fg_color="transparent")
        cfg.pack(fill="x", padx=15, pady=6)

        ctk.CTkLabel(cfg, text="Method:", text_color="#8f9bb3", font=ctk.CTkFont(size=11)).grid(
            row=0, column=0, sticky="w", pady=4
        )
        self.method_opt = ctk.CTkOptionMenu(
            cfg,
            values=["Method 1 (Standard)", "Method 2 (Mobile API)"],
            width=170,
            height=26,
            fg_color="#1a1e36",
            text_color="#00ffcc",
        )
        self.method_opt.grid(row=0, column=1, padx=(4, 15), pady=4, sticky="w")

        ctk.CTkLabel(cfg, text="Gender:", text_color="#8f9bb3", font=ctk.CTkFont(size=11)).grid(
            row=0, column=2, sticky="w", pady=4
        )
        self.gender_opt = ctk.CTkOptionMenu(
            cfg,
            values=["Female (মেয়ে)", "Male (ছেলে)"],
            width=170,
            height=26,
            fg_color="#1a1e36",
            text_color="#ffb700",
        )
        self.gender_opt.grid(row=0, column=3, padx=4, pady=4, sticky="w")

        ctk.CTkLabel(cfg, text="Names:", text_color="#8f9bb3", font=ctk.CTkFont(size=11)).grid(
            row=1, column=0, sticky="w", pady=4
        )
        self.name_opt = ctk.CTkOptionMenu(
            cfg,
            values=["Auto AI Name", "Custom Fixed Name"],
            width=170,
            height=26,
            fg_color="#1a1e36",
            text_color="#ffb700",
        )
        self.name_opt.grid(row=1, column=1, padx=(4, 15), pady=4, sticky="w")

        ctk.CTkLabel(cfg, text="Photos:", text_color="#8f9bb3", font=ctk.CTkFont(size=11)).grid(
            row=1, column=2, sticky="w", pady=4
        )
        self.photo_opt = ctk.CTkOptionMenu(
            cfg,
            values=["Auto AI Photo", "Custom Photo (নিজের পিক)", "No Photo (ফটো ছাড়া)"],
            width=190,
            height=26,
            fg_color="#1a1e36",
            text_color="#ffb700",
        )
        self.photo_opt.grid(row=1, column=3, padx=4, pady=4, sticky="w")

        ctk.CTkLabel(cfg, text="Custom Name:", text_color="#8f9bb3", font=ctk.CTkFont(size=11)).grid(
            row=2, column=0, sticky="w", pady=4
        )
        self.custom_name_entry = ctk.CTkEntry(
            cfg, width=170, height=26, fg_color="#1a1e36", placeholder_text="যদি Custom Fixed Name হয়"
        )
        self.custom_name_entry.grid(row=2, column=1, padx=(4, 15), pady=4, sticky="w")

        ctk.CTkLabel(cfg, text="Custom Pic:", text_color="#8f9bb3", font=ctk.CTkFont(size=11)).grid(
            row=2, column=2, sticky="w", pady=4
        )
        pic_box = ctk.CTkFrame(cfg, fg_color="transparent")
        pic_box.grid(row=2, column=3, padx=4, pady=4, sticky="w")
        self.custom_photo_entry = ctk.CTkEntry(
            pic_box, width=175, height=26, fg_color="#1a1e36", placeholder_text="পিকের পাথ বা Browse করুন"
        )
        self.custom_photo_entry.pack(side="left", padx=(0, 4))
        ctk.CTkButton(
            pic_box,
            text="🖼️ Browse",
            width=75,
            height=26,
            fg_color="#1f6feb",
            command=self.browse_custom_photo,
        ).pack(side="left")

        input_row = ctk.CTkFrame(self.main_container, fg_color="transparent")
        input_row.pack(fill="x", padx=15, pady=4)

        ctk.CTkLabel(input_row, text="Category:", text_color="#8f9bb3", font=ctk.CTkFont(size=11)).pack(
            side="left", padx=(0, 4)
        )
        self.cat_entry = ctk.CTkEntry(input_row, width=170, height=26, fg_color="#1a1e36", text_color="#ffffff")
        self.cat_entry.insert(0, "Video Creator")
        self.cat_entry.pack(side="left", padx=(0, 15))

        ctk.CTkLabel(input_row, text="Bio:", text_color="#8f9bb3", font=ctk.CTkFont(size=11)).pack(
            side="left", padx=(0, 4)
        )
        self.bio_entry = ctk.CTkEntry(input_row, width=360, height=26, fg_color="#1a1e36", text_color="#ffffff")
        self.bio_entry.insert(0, "Welcome to my official page! Stay connected.")
        self.bio_entry.pack(side="left")

        param = ctk.CTkFrame(self.main_container, fg_color="transparent")
        param.pack(fill="x", padx=15, pady=4)

        ctk.CTkLabel(param, text="Max Threads (1 = এক এক করে):", text_color="#8f9bb3", font=ctk.CTkFont(size=11)).pack(
            side="left"
        )
        self.threads_entry = ctk.CTkEntry(param, width=40, height=24, fg_color="#1a1e36", justify="center")
        self.threads_entry.insert(0, "1")
        self.threads_entry.pack(side="left", padx=(4, 15))

        ctk.CTkLabel(param, text="Pages/ID:", text_color="#8f9bb3", font=ctk.CTkFont(size=11)).pack(side="left")
        self.pages_per_id_entry = ctk.CTkEntry(param, width=40, height=24, fg_color="#1a1e36", justify="center")
        self.pages_per_id_entry.insert(0, "1")
        self.pages_per_id_entry.pack(side="left", padx=(4, 15))

        self.headless_check = ctk.CTkCheckBox(
            param, text="Headless Mode", text_color="#8f9bb3", font=ctk.CTkFont(size=11), fg_color="#ff2a6d"
        )
        self.headless_check.pack(side="left")

        cards = ctk.CTkFrame(self.main_container, fg_color="transparent")
        cards.pack(fill="x", padx=15, pady=6)

        for title, attr, bg, border, fg in [
            ("● SUCCESSFUL", "lbl_succ", "#0e261f", "#00e676", "#00e676"),
            ("● FAILED", "lbl_fail", "#2e141a", "#ff3366", "#ff3366"),
            ("⏳ REMAINING", "lbl_rem", "#1e1833", "#7b2cbf", "#c77dff"),
        ]:
            c = ctk.CTkFrame(cards, fg_color=bg, border_color=border, border_width=1, corner_radius=8, height=50)
            c.pack(side="left", expand=True, fill="both", padx=4)
            c.pack_propagate(False)
            ctk.CTkLabel(c, text=title, text_color=fg, font=ctk.CTkFont(size=10, weight="bold")).pack(
                anchor="w", padx=8, pady=(2, 0)
            )
            lbl = ctk.CTkLabel(c, text="0", text_color="#ffffff", font=ctk.CTkFont(size=16, weight="bold"))
            lbl.pack(anchor="w", padx=8)
            setattr(self, attr, lbl)

        self.console = ctk.CTkTextbox(
            self.main_container,
            height=160,
            fg_color="#090a10",
            border_color="#1f253d",
            border_width=1,
            text_color="#00ffcc",
            font=ctk.CTkFont(family="Consolas", size=10),
        )
        self.console.pack(fill="both", expand=True, padx=15, pady=(4, 8))
        for tag_n, col in [("cyan", "#00e5ff"), ("yellow", "#ffd600"), ("green", "#00e676"), ("red", "#ff3366")]:
            self.console.tag_config(tag_n, foreground=col)

        self.log("[SYSTEM READY] // MULTI-THREADED PAGE STUDIO LOADED...", "cyan")

        footer = ctk.CTkFrame(self.main_container, fg_color="transparent")
        footer.pack(fill="x", padx=15, pady=(0, 8))

        self.btn_start = ctk.CTkButton(
            footer,
            text="▶ Start Page Bot",
            fg_color="#ff2a6d",
            hover_color="#e01f5b",
            text_color="#ffffff",
            font=ctk.CTkFont(size=12, weight="bold"),
            width=130,
            height=32,
            command=self.start_process,
        )
        self.btn_start.pack(side="left")

        self.btn_stop = ctk.CTkButton(
            footer,
            text="⏹ Stop",
            fg_color="#33141e",
            hover_color="#4d1d2c",
            text_color="#ff4d6d",
            font=ctk.CTkFont(size=12, weight="bold"),
            width=90,
            height=32,
            command=self.stop_process,
        )
        self.btn_stop.pack(side="right")

        if not self.selected_accounts:
            self.on_folder_selected(self.folder_opt.get())

    def browse_custom_photo(self):
        path = filedialog.askopenfilename(
            title="পেজের প্রোফাইল পিকচার সিলেক্ট করুন",
            filetypes=[("Image Files", "*.jpg *.jpeg *.png *.webp"), ("All Files", "*.*")],
        )
        if path:
            self.custom_photo_entry.delete(0, "end")
            self.custom_photo_entry.insert(0, path)
            self.photo_opt.set("Custom Photo (নিজের পিক)")
            self.log(f"[PHOTO] কাস্টম পিক সিলেক্ট হয়েছে: {os.path.basename(path)}", "green")

    def on_folder_selected(self, folder_name):
        folders = ["All"] + profile_manager.get_all_folders()
        self.folder_opt.configure(values=folders)
        accs = profile_manager.load_accounts_by_folder(folder_name)
        ids = [str(a["id"]) for a in accs]
        self.account_entry.delete(0, "end")
        self.account_entry.insert(0, ", ".join(ids))
        self.lbl_profile_badge.configure(text=f"👥 {len(ids)} Profiles")
        if ids:
            self.log(f"[FOLDER] '{folder_name}' ফোল্ডার থেকে {len(ids)} টি আইডি লোড হয়েছে!", "green")
        else:
            self.log(f"[!] '{folder_name}' ফোল্ডারে কোনো আইডি পাওয়া যায়নি!", "yellow")

    def sync_db_accounts(self):
        self.on_folder_selected(self.folder_opt.get())

    def log(self, text, tag="cyan"):
        def _write():
            if self.winfo_exists():
                append_textbox_line(self.console, f"{text}\n", tag=tag, max_lines=350)

        self._safe_after(_write)

    def _safe_update(self, widget, val):
        def _u():
            if self.winfo_exists():
                widget.configure(text=str(val))

        self._safe_after(_u)

    def start_process(self):
        if self.is_running or (self._campaign_thread and self._campaign_thread.is_alive()):
            self.log("[!] আগের প্রসেস এখনো বন্ধ হচ্ছে, একটু অপেক্ষা করুন।", "yellow")
            return
        account_ids = [a.strip() for a in self.account_entry.get().split(",") if a.strip()]
        if not account_ids:
            self.log("[!] কোনো অ্যাকাউন্ট সিলেক্ট করা হয়নি!", "red")
            return
        try:
            max_workers = max(1, int(self.threads_entry.get().strip()))
        except ValueError:
            max_workers = 1
        try:
            pages_per_id = max(1, int(self.pages_per_id_entry.get().strip()))
        except ValueError:
            pages_per_id = 1

        gender = self.gender_opt.get()
        method_choice = self.method_opt.get()
        photo_mode = self.photo_opt.get()
        custom_pic = self.custom_photo_entry.get().strip()
        name_mode = self.name_opt.get()
        fixed_name = self.custom_name_entry.get().strip() if name_mode == "Custom Fixed Name" else None
        if name_mode == "Custom Fixed Name" and not fixed_name:
            self.log("[!] Custom Fixed Name খালি থাকায় Auto AI Name ব্যবহার করা হচ্ছে।", "yellow")
        if "custom" in photo_mode.lower() and not (custom_pic and os.path.isfile(custom_pic)):
            self.log("[!] Custom Photo পাথ সঠিক নয়, ফটো ছাড়াই বা পিক সিলেক্ট করে চেষ্টা করুন।", "yellow")

        custom_cat = self.cat_entry.get().strip() or "Video Creator"
        custom_bio = self.bio_entry.get().strip() or "Welcome to my page"
        is_headless = bool(self.headless_check.get())

        self.lbl_succ.configure(text="0")
        self.lbl_fail.configure(text="0")
        self.lbl_rem.configure(text="0")
        self.is_running = True
        self.engine.is_running = True
        self.btn_start.configure(text="⏸ Running...", fg_color="#ff8800", state="disabled")
        self._campaign_thread = threading.Thread(
            target=self._run_multithreaded_campaign,
            args=(
                account_ids,
                max_workers,
                pages_per_id,
                gender,
                method_choice,
                photo_mode,
                custom_pic,
                fixed_name,
                custom_cat,
                custom_bio,
                is_headless,
            ),
            daemon=True,
        )
        self._campaign_thread.start()

    def stop_process(self):
        self.is_running = False
        self.engine.stop()
        self.log("[ABORTED] প্রক্রিয়া থামানো হচ্ছে...", "red")

    def _run_multithreaded_campaign(
        self,
        account_ids,
        max_workers,
        pages_per_id,
        gender,
        method_choice,
        photo_mode,
        custom_pic,
        fixed_name,
        custom_cat,
        custom_bio,
        is_headless,
    ):
        all_db_accs = {str(acc["id"]): acc for acc in profile_manager.load_accounts()}
        unique_account_ids = list(dict.fromkeys(account_ids))
        total = len(unique_account_ids) * pages_per_id
        succ, fail, completed = 0, 0, 0
        stats_lock = threading.Lock()
        self._safe_update(self.lbl_rem, total)

        def _pick_unique_auto_name(used_set):
            is_male = "male" in gender.lower() and "female" not in gender.lower()
            pool = list(DEFAULT_MALE_NAMES if is_male else DEFAULT_FEMALE_NAMES)
            random.shuffle(pool)
            for cand in pool:
                if cand not in used_set:
                    used_set.add(cand)
                    return cand
            base = random.choice(pool)
            candidate = f"{base} {random.randint(10, 99)}"
            while candidate in used_set:
                candidate = f"{base} {random.randint(100, 999)}"
            used_set.add(candidate)
            return candidate

        def worker_task(acc_id, page_round, used_names_for_acc):
            if not self.is_running:
                return False
            acc_data = all_db_accs.get(acc_id, {})
            if sys.platform == "win32":
                asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)

            def cb_log(msg, level="info"):
                tag_map = {"info": "cyan", "success": "green", "error": "red", "warning": "yellow"}
                self.log(f"[ID: {acc_id}] {msg}", tag_map.get(level, "cyan"))

            try:
                if fixed_name:
                    chosen_name = f"{fixed_name} {page_round}" if pages_per_id > 1 else fixed_name
                else:
                    chosen_name = _pick_unique_auto_name(used_names_for_acc)
                return loop.run_until_complete(
                    self.engine.create_page(
                        account_id=acc_id,
                        page_name=chosen_name,
                        category=custom_cat,
                        bio=custom_bio,
                        gender=gender,
                        method_choice=method_choice,
                        photo_type=photo_mode,
                        custom_photo_path=custom_pic,
                        cookies=acc_data.get("cookies", ""),
                        proxy=acc_data.get("proxy", ""),
                        account_data=acc_data,
                        headless=is_headless,
                        log_callback=cb_log,
                    )
                )
            except Exception as e:
                self.log(f"[!] থ্রেড ক্র্যাশ ({acc_id}): {e}", "red")
                return False
            finally:
                if not loop.is_closed():
                    loop.close()

        def account_worker(acc_id):
            nonlocal succ, fail, completed
            used_names_for_acc = set()
            for p_idx in range(1, pages_per_id + 1):
                if not self.is_running:
                    break
                res = worker_task(acc_id, p_idx, used_names_for_acc)
                with stats_lock:
                    completed += 1
                    if res is True:
                        succ += 1
                        cur_s = succ
                    else:
                        fail += 1
                        cur_f = fail
                    rem_v = max(0, total - completed)
                if res is True:
                    self._safe_update(self.lbl_succ, cur_s)
                else:
                    self._safe_update(self.lbl_fail, cur_f)
                self._safe_update(self.lbl_rem, rem_v)
                if res == "RateLimit":
                    remaining_skip = pages_per_id - p_idx
                    if remaining_skip > 0:
                        with stats_lock:
                            completed += remaining_skip
                            fail += remaining_skip
                            cur_f = fail
                            rem_v = max(0, total - completed)
                        self._safe_update(self.lbl_fail, cur_f)
                        self._safe_update(self.lbl_rem, rem_v)
                    break

        if max_workers == 1:
            for aid in unique_account_ids:
                if not self.is_running:
                    break
                account_worker(aid)
        else:
            with ThreadPoolExecutor(max_workers=max_workers) as executor:
                futures = [executor.submit(account_worker, aid) for aid in unique_account_ids if self.is_running]
                for future in as_completed(futures):
                    try:
                        future.result()
                    except Exception:
                        pass

        if self.is_running:
            self.log("🎉 সমস্ত পেজ ক্রিয়েশন টাস্ক সম্পন্ন হয়েছে!", "green")
        self.is_running = False
        self._r_btn_reset()
        gc.collect()

    def _r_btn_reset(self):
        def _f():
            if self.winfo_exists():
                self.btn_start.configure(text="▶ Start Page Bot", fg_color="#ff2a6d", state="normal")

        self._safe_after(_f)


if __name__ == "__main__":
    ctk.set_appearance_mode("Dark")
    ctk.set_default_color_theme("blue")
    app = ctk.CTk()
    app.geometry("400x200")
    app.title("Page Creator Standalone Test")

    def open_tool():
        popup = FacebookPageCreatorPopup(master=app)
        popup.deiconify()

    ctk.CTkButton(app, text="Open Page Creator Studio Pro", fg_color="#ff2a6d", command=open_tool).pack(expand=True)
    app.mainloop()