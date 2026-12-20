import os
import asyncio
import pyotp
from playwright.async_api import async_playwright
import profile_manager
from utils import (
    DEFAULT_USER_AGENT,
    STEALTH_INIT_SCRIPT,
    cleanup_profile_locks,
    extract_c_user_from_cookies,
    extract_clean_fb_cookies_json,
    format_proxy,
    sanitize_cookies,
    seed_context_cookies_if_needed,
)


class FacebookLoginBot:
    def __init__(self, base_profile_dir="browser_sessions"):
        self.base_profile_dir = base_profile_dir
        os.makedirs(self.base_profile_dir, exist_ok=True)

    async def dismiss_cookie_banner(self, page):
        """ফেসবুকের Cookie Consent ব্যানার থাকলে অটো গ্রহণ করে"""
        consent_selectors = [
            'button[data-cookiebanner="accept_button"]',
            'div[aria-label="Allow all cookies" i][role="button"]',
            'div[aria-label="Accept all" i][role="button"]',
            'button:has-text("Allow all cookies")',
            'button:has-text("Accept all")',
            'div[aria-label*="ملفات تعريف الارتباط" i][role="button"]',
            'div[aria-label*="সব কুকি" i][role="button"]',
        ]
        for sel in consent_selectors:
            try:
                btn = page.locator(sel).first
                if await btn.count() > 0 and await btn.is_visible():
                    await btn.click()
                    await asyncio.sleep(1.0)
                    break
            except Exception:
                continue

    async def handle_save_device_prompt(self, page):
        """লগইনের পর Save login info / Trust browser স্ক্রিন এলে সেভ করে সেশন স্থায়ী করে"""
        try:
            url = (page.url or "").lower()
            is_save_url = "save-device" in url or "one_click_login" in url or "remember_browser" in url
            has_save_dialog = False
            if not is_save_url:
                try:
                    has_save_dialog = await page.evaluate(
                        """() => {
                            const txt = (document.body && document.body.innerText || '').toLowerCase();
                            return txt.includes('save your login info') ||
                                   txt.includes('save login info') ||
                                   txt.includes('remember browser') ||
                                   txt.includes('trust this device') ||
                                   txt.includes('লগইন তথ্য সেভ') ||
                                   txt.includes('حفظ معلومات تسجيل الدخول');
                        }"""
                    )
                except Exception:
                    has_save_dialog = False

            if is_save_url or has_save_dialog:
                # সেশন স্থায়ী রাখতে আগে Save / OK / Trust ক্লিক করতে হবে (Not now নয়)
                save_first_selectors = [
                    'button:has-text("Save info")',
                    'div[role="button"]:has-text("Save info")',
                    'a[role="button"]:has-text("Save info")',
                    'button:has-text("Yes, save")',
                    'div[role="button"]:has-text("Save login info")',
                    'button:has-text("Save")',
                    'div[role="button"]:has-text("Save")',
                    'button:has-text("OK")',
                    'div[role="button"]:has-text("OK")',
                    'div[role="button"]:has-text("Trust this device")',
                    'button:has-text("Trust this device")',
                    'button:has-text("Trust this browser")',
                    'div[role="button"]:has-text("Trust this browser")',
                    'button:has-text("Trust")',
                    'div[role="button"]:has-text("সেভ করুন")',
                    'div[role="button"]:has-text("সংরক্ষণ করুন")',
                    'div[role="button"]:has-text("ঠিক আছে")',
                    'div[role="button"]:has-text("حفظ")',
                    'div[role="button"]:has-text("موافق")',
                    'button:has-text("Not now")',
                    'a:has-text("Not now")',
                    'div[role="button"]:has-text("Not now")',
                ]
                for sel in save_first_selectors:
                    btn = page.locator(sel).first
                    if await btn.count() > 0 and await btn.is_visible():
                        await btn.click()
                        await asyncio.sleep(2.5)
                        break
                if is_save_url:
                    await page.goto("https://www.facebook.com/", timeout=30000, wait_until="domcontentloaded")
                    await asyncio.sleep(1.5)
        except Exception:
            pass

    async def _has_visible_login_form(self, page):
        try:
            loc = page.locator(
                'div[role="dialog"] input[type="password"], input[type="password"], input#pass, input[name="pass"]'
            )
            cnt = await loc.count()
            for i in range(min(cnt, 6)):
                try:
                    if await loc.nth(i).is_visible():
                        return True
                except Exception:
                    continue
        except Exception:
            pass
        return False

    async def _has_visible_selector(self, page, selector):
        try:
            loc = page.locator(selector)
            cnt = await loc.count()
            for i in range(min(cnt, 4)):
                try:
                    if await loc.nth(i).is_visible():
                        return True
                except Exception:
                    continue
        except Exception:
            pass
        return False

    async def verify_page_state(self, page):
        try:
            await page.wait_for_selector(
                'div[role="feed"], div[role="navigation"], div[role="main"], '
                'input[type="password"], input#pass, input#approvals_code, '
                'div[role="button"]:has-text("Continue")',
                timeout=8000,
            )
        except Exception:
            pass
        await asyncio.sleep(1.5)
        await self.handle_save_device_prompt(page)

        try:
            url = (page.url or "").lower()
            content = (await page.content()).lower()
        except Exception:
            return "NetworkError"

        wrong_pass_hints = [
            "the password you’ve entered is incorrect",
            "the password you entered is incorrect",
            "wrong password",
            "contraseña incorrecta",
            "неверный пароль",
            "mật khẩu không chính xác",
            "كلمة السر التي أدخلتها غير صحيحة",
            "كلمة المرور غير صحيحة",
            "আপনার দেওয়া পাসওয়ার্ডটি ভুল",
            "পাসওয়ার্ডটি ভুল",
        ]
        if any(hint in content for hint in wrong_pass_hints):
            return "WrongPassword"

        if any(x in url for x in ["suspended", "account_disabled", "checkpoint/disabled"]):
            return "Dead"

        exact_dead_phrases = [
            "your account has been disabled",
            "we suspended your account",
            "tu cuenta ha sido inhabilitada",
            "мы заблокировали ваш аккаунт",
            "تم تعطيل حسابك",
            "قمنا بتعليق حسابك",
            "আপনার অ্যাকাউন্টটি নিষ্ক্রিয় করা হয়েছে",
            "আমরা আপনার অ্যাকাউন্ট স্থগিত করেছি",
        ]
        if any(phrase in content for phrase in exact_dead_phrases):
            return "Dead"

        checkpoint_hints = [
            "approvals_code",
            "two-factor authentication",
            "enter login code",
            "أدخل رمز تسجيل الدخول",
            "المصادقة الثنائية",
            "টু-ফ্যাক্টর",
        ]
        if any(x in url for x in ["checkpoint", "two_step_verification", "login/checkpoint", "recover/code"]) or any(
            h in content for h in checkpoint_hints
        ):
            return "Checkpoint"

        has_visible_pass = await self._has_visible_login_form(page)

        has_c_user = False
        has_xs = False
        try:
            cookies = await page.context.cookies()
            has_c_user = any(c.get("name") == "c_user" and str(c.get("value", "")).strip().isdigit() for c in cookies)
            has_xs = any(c.get("name") == "xs" and str(c.get("value", "")).strip() for c in cookies)
        except Exception:
            pass

        if not has_visible_pass and has_c_user and has_xs:
            live_selectors = [
                'div[role="feed"]',
                'div[role="navigation"]',
                'input[type="search"][role="combobox"]',
                'div[aria-label="Your profile" i]',
                'div[aria-label="Messenger" i]',
                'a[aria-label="Home"]',
                'a[aria-label="হোম"]',
                'a[aria-label="الصفحة الرئيسية"]',
            ]
            for sel in live_selectors:
                if await self._has_visible_selector(page, sel):
                    return "Live"

            if (
                "facebook.com" in url
                and not any(x in url for x in ["login", "checkpoint", "two_step_verification", "recover", "r.php"])
            ):
                return "Live"

        return "LoginRequired"

    async def handle_2fa_if_needed(self, page, two_factor_secret, log_callback=None):
        if not two_factor_secret or not str(two_factor_secret).strip():
            return False
        try:
            clean_secret = str(two_factor_secret).replace(" ", "").replace("-", "").strip().upper()
            otp_code = pyotp.TOTP(clean_secret).now()
            code_input = None
            for sel in [
                'input#approvals_code',
                'input[name="approvals_code"]',
                'input[autocomplete="one-time-code"]',
                'input[type="tel"]',
                'div[role="main"] input[type="text"]',
                'form input[type="text"]',
            ]:
                loc = page.locator(sel)
                for i in range(min(await loc.count(), 4)):
                    cand = loc.nth(i)
                    if await cand.is_visible():
                        aria = (await cand.get_attribute("aria-label") or "").lower()
                        if any(sk in aria for sk in ("search", "খুঁজুন", "بحث")):
                            continue
                        code_input = cand
                        break
                if code_input:
                    break

            if code_input:
                if log_callback:
                    log_callback("🔐 2FA OTP অটো-ফিল করা হচ্ছে...", "info")
                await code_input.fill(otp_code)
                await asyncio.sleep(0.5)
                submit_btn = page.locator(
                    'button#checkpointSubmitButton, button[type="submit"], '
                    'div[role="button"]:has-text("Continue"), '
                    'div[role="button"]:has-text("متابعة"), '
                    'div[role="button"]:has-text("চালিয়ে যান")'
                ).first
                if await submit_btn.count() > 0 and await submit_btn.is_visible():
                    await submit_btn.click()
                else:
                    await code_input.press("Enter")
                await asyncio.sleep(4.0)

                for trust_sel in [
                    'button#checkpointSubmitButton',
                    'div[role="button"]:has-text("Trust this device")',
                    'button:has-text("Trust this device")',
                    'div[role="button"]:has-text("Save")',
                    'div[role="button"]:has-text("الوثوق بهذا الجهاز")',
                    'div[role="button"]:has-text("حفظ")',
                    'div[role="button"]:has-text("চালিয়ে যান")',
                    'button:has-text("Continue")',
                ]:
                    trust_btn = page.locator(trust_sel).first
                    if await trust_btn.count() > 0 and await trust_btn.is_visible():
                        await trust_btn.click()
                        await asyncio.sleep(3.0)
                        break
                return True
        except Exception as e:
            if log_callback:
                log_callback(f"⚠️ 2FA অটো-ফিল সমস্যা: {e}", "warning")
        return False

    async def extract_and_save_cookies(self, context, account_id):
        try:
            acc_dir = os.path.join(self.base_profile_dir, str(account_id))
            os.makedirs(acc_dir, exist_ok=True)
            all_cookies = await context.cookies()
            clean_json = extract_clean_fb_cookies_json(all_cookies)
            try:
                await context.storage_state(path=os.path.join(acc_dir, "state.json"))
            except Exception:
                pass
            if clean_json:
                profile_manager.update_account_cookies(account_id, clean_json)
        except Exception:
            pass

    async def _find_visible_password_input(self, page):
        for sel in [
            'div[role="dialog"] input[type="password"]',
            'input[type="password"]',
            "input#pass",
            'input[name="pass"]',
            'input[autocomplete="current-password"]',
        ]:
            loc = page.locator(sel)
            try:
                cnt = await loc.count()
                for i in range(min(cnt, 5)):
                    cand = loc.nth(i)
                    if await cand.is_visible():
                        return cand
            except Exception:
                continue
        return None

    async def handle_profile_selection_login(self, page, password, log_callback=None, fb_uid=""):
        """কুকিজ দিয়ে আইডি শো করলে বা প্রোফাইল কার্ড দেখালে অটো ক্লিক করে পাসওয়ার্ড দিয়ে লগইন করে"""
        try:
            clicked_continue = False
            pass_input = await self._find_visible_password_input(page)

            if not pass_input:
                btn_selectors = [
                    'div[role="button"]:has-text("Continue")',
                    'button:has-text("Continue")',
                    'div[role="button"]:has-text("متابعة")',
                    'button:has-text("متابعة")',
                    'div[role="button"]:has-text("চালিয়ে যান")',
                    'div[role="button"]:has-text("Continuar")',
                    'div[role="button"]:has-text("Продолжить")',
                    'div[role="button"]:has-text("Tiếp tục")',
                    'div[data-testid="royal_login_profile"]',
                    'a[ajaxify*="login"]',
                    'div[role="dialog"] div[role="button"]:has-text("Log in")',
                    'div[role="dialog"] button:has-text("Log in")',
                    'button[data-testid="royal_login_button"]',
                ]
                continue_loc = None
                for selector in btn_selectors:
                    elements = page.locator(selector)
                    for i in range(min(await elements.count(), 8)):
                        btn = elements.nth(i)
                        try:
                            if await btn.is_visible():
                                box = await btn.bounding_box()
                                if box and box["width"] > 70 and box["height"] > 22:
                                    continue_loc = btn
                                    break
                        except Exception:
                            continue
                    if continue_loc:
                        break

                if continue_loc:
                    await continue_loc.click()
                    clicked_continue = True
                    await asyncio.sleep(2.5)
                    await self.handle_save_device_prompt(page)
                    if not await self._has_visible_login_form(page):
                        cur_state = await self.verify_page_state(page)
                        if cur_state == "Live":
                            return True
                    pass_input = await self._find_visible_password_input(page)

            if not pass_input:
                # শেষ চেষ্টা: পাসওয়ার্ড বক্স লোড হওয়ার জন্য একটু অপেক্ষা
                for sel in [
                    'div[role="dialog"] input[type="password"]',
                    'input[type="password"]',
                    "input#pass",
                    'input[name="pass"]',
                ]:
                    loc = page.locator(sel).first
                    try:
                        await loc.wait_for(state="visible", timeout=2000)
                        if await loc.is_visible():
                            pass_input = loc
                            break
                    except Exception:
                        continue

            if pass_input and password and str(password).strip():
                if fb_uid:
                    try:
                        email_input = page.locator(
                            'div[role="dialog"] input[name="email"], input#email, input[name="email"], input[autocomplete="username"]'
                        ).first
                        if await email_input.count() > 0 and await email_input.is_visible():
                            cur_val = (await email_input.input_value() or "").strip()
                            if not cur_val:
                                await email_input.click()
                                await email_input.fill(str(fb_uid).strip())
                                await asyncio.sleep(0.3)
                    except Exception:
                        pass

                if log_callback:
                    log_callback("🔐 আইডি পাওয়া গেছে — অটোমেটিক পাসওয়ার্ড দিয়ে লগইন করা হচ্ছে...", "info")
                await pass_input.click()
                await pass_input.fill(str(password).strip())
                await asyncio.sleep(0.5)
                sub_btn = page.locator(
                    'div[role="dialog"] button[type="submit"], div[role="dialog"] button[name="login"], '
                    'button[name="login"], button#loginbutton, button[data-testid="royal_login_button"], '
                    'button[type="submit"], input[type="submit"], '
                    'div[role="dialog"] div[role="button"]:has-text("Log in"), '
                    'div[role="button"][aria-label*="Log in" i], '
                    'div[role="dialog"] div[role="button"]:has-text("تسجيل الدخول"), '
                    'div[role="dialog"] div[role="button"]:has-text("লগ ইন")'
                ).first
                if await sub_btn.count() > 0 and await sub_btn.is_visible():
                    await sub_btn.click()
                else:
                    await pass_input.press("Enter")
                await asyncio.sleep(4.5)
                await self.handle_save_device_prompt(page)
                return True
            return clicked_continue
        except Exception as e:
            if log_callback:
                log_callback(f"সিলেকশন হ্যান্ডলিং ত্রুটি: {e}", "warning")
        return False

    async def _fill_and_submit_standard_login(self, page, fb_uid, password, log_callback=None):
        if not password or not str(password).strip():
            return False

        await self.dismiss_cookie_banner(page)

        pass_input = await self._find_visible_password_input(page)
        if not pass_input:
            try:
                await page.goto("https://www.facebook.com/login.php", timeout=30000, wait_until="domcontentloaded")
                await asyncio.sleep(2.0)
                await self.dismiss_cookie_banner(page)
                pass_input = await self._find_visible_password_input(page)
            except Exception:
                pass

        email_input = page.locator(
            'input#email, input[name="email"], input[autocomplete="username"], input[type="email"]'
        ).first

        if fb_uid and await email_input.count() > 0 and await email_input.is_visible():
            try:
                cur_email = (await email_input.input_value() or "").strip()
            except Exception:
                cur_email = ""
            if not cur_email:
                await email_input.click()
                await email_input.fill(str(fb_uid).strip())
                await asyncio.sleep(0.3)

        if pass_input and await pass_input.is_visible():
            if log_callback:
                log_callback("🔐 অটোমেটিক পাসওয়ার্ড বসিয়ে লগইন সাবমিট করা হচ্ছে...", "info")
            await pass_input.click()
            await pass_input.fill(str(password).strip())
            await asyncio.sleep(0.4)

            login_btn = page.locator(
                'button[name="login"], button#loginbutton, button[data-testid="royal_login_button"], '
                'div[role="button"][aria-label*="Log in" i], '
                'div[role="button"][aria-label*="تسجيل الدخول" i], div[role="button"][aria-label*="লগ ইন" i], '
                'button[type="submit"], input[type="submit"]'
            ).first
            if await login_btn.count() > 0 and await login_btn.is_visible():
                await login_btn.click()
            else:
                await pass_input.press("Enter")
            await asyncio.sleep(4.5)
            await self.handle_save_device_prompt(page)
            return True
        return False

    async def ensure_authenticated(self, page, context, account_data, log_callback=None, mark_dead_on_fail=True):
        """লগইন যাচাই করে, কুকিজ দিয়ে আইডি এনে পাসওয়ার্ড অটো-ফিল করে এবং সেশন স্থায়ীভাবে সেভ রাখে"""
        account_id = str(account_data.get("id", ""))
        cookies_str = account_data.get("cookies") or ""
        password = account_data.get("password") or ""
        two_factor_secret = account_data.get("two_factor_secret") or ""
        fb_uid = account_data.get("fb_uid") or account_data.get("email") or extract_c_user_from_cookies(cookies_str)

        # ১. প্রথমে ব্রাউজার প্রোফাইল খালি থাকলে বা ভিন্ন কুকি দিলে পেজ ভিজিটের আগেই কুকি/state.json বসিয়ে নেওয়া
        await seed_context_cookies_if_needed(context, account_id, cookies_str, self.base_profile_dir)

        try:
            await page.goto("https://www.facebook.com/", timeout=35000, wait_until="domcontentloaded")
        except Exception:
            pass

        await self.dismiss_cookie_banner(page)
        state = await self.verify_page_state(page)

        existing_c_user = ""
        existing_has_xs = False
        try:
            cur_cookies = await context.cookies()
            for ck in cur_cookies:
                if ck.get("name") == "c_user" and str(ck.get("value", "")).strip().isdigit():
                    existing_c_user = str(ck.get("value", "")).strip()
                elif ck.get("name") == "xs" and str(ck.get("value", "")).strip():
                    existing_has_xs = True
        except Exception:
            pass

        if not fb_uid and existing_c_user:
            fb_uid = existing_c_user

        # ২. কুকিজ আছে কিন্তু পেজ ধীরগতির কারণে প্রথমবার ডিটেক্ট না হলে একবার পুনরায় যাচাই
        if state == "LoginRequired" and existing_c_user and existing_has_xs:
            try:
                await asyncio.sleep(1.5)
                await page.goto("https://www.facebook.com/", timeout=35000, wait_until="domcontentloaded")
                await self.dismiss_cookie_banner(page)
                state = await self.verify_page_state(page)
            except Exception:
                pass

        # ৩. তখনও LoginRequired হলে এবং DB-তে অন্য বা নতুন কুকিজ থাকলে যোগ করা (কাজ করা কুকিজ মুছে না ফেলা)
        parsed_cookies = sanitize_cookies(cookies_str)
        if state not in ["Live", "Dead", "Checkpoint", "WrongPassword"] and parsed_cookies:
            parsed_c_user = next(
                (str(c.get("value", "")).strip() for c in parsed_cookies if c.get("name") == "c_user" and str(c.get("value", "")).strip().isdigit()),
                "",
            )
            if not existing_c_user or (parsed_c_user and parsed_c_user != existing_c_user):
                try:
                    await context.add_cookies(parsed_cookies)
                    await page.goto("https://www.facebook.com/", timeout=35000, wait_until="domcontentloaded")
                    await self.dismiss_cookie_banner(page)
                    state = await self.verify_page_state(page)
                    if not fb_uid and parsed_c_user:
                        fb_uid = parsed_c_user
                except Exception:
                    pass

        # ৪. কুকিজ দিয়ে লোড হওয়া আইডিতে পাসওয়ার্ড বসিয়ে অটো লগইন / Standard Login
        login_performed = False
        if state not in ["Live", "Dead", "Checkpoint", "WrongPassword"]:
            handled = await self.handle_profile_selection_login(page, password, log_callback, fb_uid=fb_uid)
            if handled:
                login_performed = True
            state = await self.verify_page_state(page)

            if state not in ["Live", "Dead", "Checkpoint", "WrongPassword"] and (not handled or state == "LoginRequired"):
                if await self._fill_and_submit_standard_login(page, fb_uid, password, log_callback):
                    login_performed = True
                state = await self.verify_page_state(page)

            if state == "LoginRequired" and password and str(password).strip():
                try:
                    await page.goto("https://m.facebook.com/login.php", timeout=30000, wait_until="domcontentloaded")
                    await asyncio.sleep(2.0)
                    if await self._fill_and_submit_standard_login(page, fb_uid, password, log_callback):
                        login_performed = True
                    state = await self.verify_page_state(page)
                    if state == "Live":
                        await page.goto("https://www.facebook.com/", timeout=30000, wait_until="domcontentloaded")
                        await asyncio.sleep(1.5)
                        await self.handle_save_device_prompt(page)
                except Exception:
                    pass

        if state == "Checkpoint" and two_factor_secret:
            if await self.handle_2fa_if_needed(page, two_factor_secret, log_callback):
                login_performed = True
                await asyncio.sleep(1.5)
                await self.handle_save_device_prompt(page)
                state = await self.verify_page_state(page)

        if state == "Live":
            await self.handle_save_device_prompt(page)
            if login_performed:
                await asyncio.sleep(1.2)
            await self.extract_and_save_cookies(context, account_id)
            profile_manager.update_account_status(account_id, "Live")
            return True, state

        if mark_dead_on_fail and state in ["Checkpoint", "Dead", "WrongPassword", "LoginRequired"]:
            final_status = state if state in ("Checkpoint", "Dead", "WrongPassword", "LoginRequired") else "Dead"
            profile_manager.update_account_status(account_id, final_status)

        return False, state

    async def open_profile_session(
        self,
        account_id,
        fb_uid="",
        password="",
        cookies_str="",
        proxy=None,
        two_factor_secret="",
        headless=False,
        keep_open=False,
        target_url="https://www.facebook.com/",
        log_callback=None,
    ):
        user_data_dir = os.path.join(self.base_profile_dir, str(account_id))
        os.makedirs(user_data_dir, exist_ok=True)
        cleanup_profile_locks(user_data_dir)

        launch_args = [
            "--disable-notifications",
            "--disable-blink-features=AutomationControlled",
            "--disable-infobars",
            "--no-sandbox",
            "--disable-dev-shm-usage",
        ]
        proxy_config = format_proxy(proxy)
        p = await async_playwright().start()
        context = None
        state = "Error"

        try:
            context = await p.chromium.launch_persistent_context(
                user_data_dir=user_data_dir,
                headless=headless,
                user_agent=DEFAULT_USER_AGENT,
                args=launch_args,
                proxy=proxy_config,
                viewport={"width": 1280, "height": 720} if not headless else None,
            )
            await context.add_init_script(STEALTH_INIT_SCRIPT)

            page = context.pages[0] if context.pages else await context.new_page()
            if log_callback:
                log_callback(f"লগইন চেক করা হচ্ছে (ID: {account_id})...", "info")

            ok, state = await self.ensure_authenticated(
                page,
                context,
                {
                    "id": account_id,
                    "fb_uid": fb_uid,
                    "password": password,
                    "cookies": cookies_str,
                    "two_factor_secret": two_factor_secret,
                },
                log_callback=log_callback,
                mark_dead_on_fail=not keep_open,
            )

            if ok:
                if log_callback:
                    log_callback(f"🟢 ID {account_id}: সফলভাবে লগইন সম্পন্ন!", "success")
                if target_url and target_url.rstrip("/") != "https://www.facebook.com":
                    try:
                        await page.goto(target_url, timeout=30000, wait_until="domcontentloaded")
                    except Exception:
                        pass
            elif not keep_open and state in ["Checkpoint", "Dead", "WrongPassword", "LoginRequired"]:
                if log_callback:
                    log_callback(f"🔴 ID {account_id}: লগইন ব্যর্থ ({state})! Dead-Issues ফোল্ডারে সরানো হলো।", "error")
            elif keep_open and log_callback:
                log_callback(f"🟡 ID {account_id}: অটো-লগইন হয়নি ({state}) — ম্যানুয়াল লগইনের জন্য ব্রাউজার খোলা আছে।", "warning")

            if keep_open:
                if log_callback:
                    log_callback(f"🌐 প্রোফাইল {account_id} ব্রাউজারে ওপেন রাখা হয়েছে।", "info")
                saved_manual = ok
                last_cookie_sync = 0
                while True:
                    try:
                        if not context.pages:
                            break
                        active_page = context.pages[-1]
                        cur_url = (active_page.url or "").lower()
                        cookies_now = await context.cookies()
                        has_c_user = any(
                            c.get("name") == "c_user" and str(c.get("value", "")).strip().isdigit()
                            for c in cookies_now
                        )
                        has_xs = any(
                            c.get("name") == "xs" and str(c.get("value", "")).strip()
                            for c in cookies_now
                        )
                        is_blocked_url = any(
                            x in cur_url
                            for x in ["checkpoint", "two_step_verification", "login", "disabled", "suspended"]
                        )
                        if (
                            has_c_user
                            and has_xs
                            and "facebook.com" in cur_url
                            and not is_blocked_url
                            and not await self._has_visible_login_form(active_page)
                        ):
                            if not saved_manual:
                                await self.extract_and_save_cookies(context, account_id)
                                profile_manager.update_account_status(str(account_id), "Live")
                                saved_manual = True
                                state = "Live"
                                if log_callback:
                                    log_callback(
                                        f"🟢 ID {account_id}: ম্যানুয়াল লগইন সফল ও কুকিজ সেভ হয়েছে!",
                                        "success",
                                    )
                            else:
                                last_cookie_sync += 1
                                if last_cookie_sync >= 10:
                                    await self.extract_and_save_cookies(context, account_id)
                                    last_cookie_sync = 0
                        await asyncio.sleep(1.5)
                    except Exception:
                        break
            else:
                await asyncio.sleep(1.0)

        except Exception as e:
            if log_callback:
                log_callback(f"সেশন এক্সেপশন ({account_id}): {e}", "error")
            state = "Error"
        finally:
            if context:
                try:
                    if state == "Live":
                        await self.extract_and_save_cookies(context, account_id)
                except Exception:
                    pass
                try:
                    await context.close()
                except Exception:
                    pass
            try:
                await p.stop()
            except Exception:
                pass
        return state

    async def run_batch_login(self, selected_accounts, max_concurrency=2, log_callback=None):
        if not selected_accounts:
            if log_callback:
                log_callback("কোনো অ্যাকাউন্ট নির্বাচন করা হয়নি।", "warning")
            return

        semaphore = asyncio.Semaphore(max_concurrency)

        async def worker(acc):
            async with semaphore:
                await self.open_profile_session(
                    account_id=acc.get("id"),
                    fb_uid=acc.get("fb_uid") or acc.get("email") or "",
                    password=acc.get("password") or "",
                    cookies_str=acc.get("cookies") or "",
                    proxy=acc.get("proxy") or "",
                    two_factor_secret=acc.get("two_factor_secret") or "",
                    headless=False,
                    keep_open=False,
                    log_callback=log_callback,
                )

        await asyncio.gather(*[worker(acc) for acc in selected_accounts])
        if log_callback:
            log_callback("✅ সমস্ত নির্বাচিত অ্যাকাউন্টের লগইন প্রসেস সম্পন্ন হয়েছে!", "success")