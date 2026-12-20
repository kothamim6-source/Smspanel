import os
import asyncio
import logging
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

logging.basicConfig(
    filename="checker_activity.log",
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(message)s",
    encoding="utf-8",
)


class FacebookAccountChecker:
    def __init__(self, session_dir="browser_sessions", headless=True, max_concurrency=5):
        self.session_dir = session_dir
        self.headless = headless
        try:
            self.max_concurrency = max(1, int(max_concurrency))
        except (ValueError, TypeError):
            self.max_concurrency = 5
        os.makedirs(self.session_dir, exist_ok=True)

    async def extract_profile_metadata(self, page):
        metadata = {"name": "Unknown", "pages": []}
        try:
            skip_names = {
                "home", "facebook", "menu", "friends", "watch", "marketplace",
                "video", "reels", "gaming", "pages", "groups", "memories",
            }
            name_locator = page.locator(
                'div[role="navigation"] a[href*="/me"] span, a[href*="profile.php"] span[dir="auto"]'
            )
            if await name_locator.count() > 0:
                txt_name = (await name_locator.first.inner_text() or "").strip()
                if txt_name and len(txt_name) > 2 and txt_name.lower() not in skip_names:
                    metadata["name"] = txt_name
        except Exception:
            pass
        return metadata

    async def _dismiss_cookie_banner(self, page):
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

    async def _handle_save_device(self, page):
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
                for sel in [
                    'button:has-text("Save info")',
                    'div[role="button"]:has-text("Save info")',
                    'a[role="button"]:has-text("Save info")',
                    'button:has-text("Save")',
                    'div[role="button"]:has-text("Save")',
                    'button:has-text("OK")',
                    'div[role="button"]:has-text("OK")',
                    'div[role="button"]:has-text("Trust this device")',
                    'button:has-text("Trust this device")',
                    'button:has-text("Trust")',
                    'div[role="button"]:has-text("সেভ করুন")',
                    'div[role="button"]:has-text("ঠিক আছে")',
                    'button:has-text("Not now")',
                    'div[role="button"]:has-text("Not now")',
                ]:
                    btn = page.locator(sel).first
                    if await btn.count() > 0 and await btn.is_visible():
                        await btn.click()
                        await asyncio.sleep(2.0)
                        break
                if is_save_url:
                    await page.goto("https://www.facebook.com/", timeout=30000, wait_until="domcontentloaded")
                    await asyncio.sleep(2.0)
        except Exception:
            pass

    async def _save_fresh_cookies(self, context, account_id):
        try:
            acc_dir = os.path.join(self.session_dir, str(account_id))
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

    async def _try_2fa(self, page, two_factor_secret):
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
                    'button:has-text("Continue")',
                ]:
                    trust_btn = page.locator(trust_sel).first
                    if await trust_btn.count() > 0 and await trust_btn.is_visible():
                        await trust_btn.click()
                        await asyncio.sleep(3.0)
                        break
                return True
        except Exception:
            pass
        return False

    async def _has_visible_login_form(self, page):
        try:
            loc = page.locator('input[type="password"], input#pass, input[name="pass"]')
            cnt = await loc.count()
            for i in range(min(cnt, 5)):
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

    async def _detect_state(self, page):
        await self._handle_save_device(page)
        current_url = (page.url or "").lower()
        page_text = (await page.content()).lower()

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
        if any(hint in page_text for hint in wrong_pass_hints):
            return "WrongPassword"

        if (
            any(x in current_url for x in ["checkpoint", "two_step_verification", "login/checkpoint", "recover/code"])
            or "approvals_code" in page_text
            or "two-factor authentication" in page_text
        ):
            return "Checkpoint"

        if (
            any(x in current_url for x in ["disabled", "suspended", "account_disabled"])
            or "your account has been disabled" in page_text
            or "we suspended your account" in page_text
            or "تم تعطيل حسابك" in page_text
            or "আপনার অ্যাকাউন্টটি নিষ্ক্রিয় করা হয়েছে" in page_text
        ):
            return "Dead"

        has_c_user = False
        has_xs = False
        try:
            cookies = await page.context.cookies()
            has_c_user = any(c.get("name") == "c_user" and str(c.get("value", "")).strip().isdigit() for c in cookies)
            has_xs = any(c.get("name") == "xs" and str(c.get("value", "")).strip() for c in cookies)
        except Exception:
            pass

        has_visible_pass = await self._has_visible_login_form(page)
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

            if "facebook.com" in current_url and not any(x in current_url for x in ["login", "recover", "checkpoint", "r.php"]):
                return "Live"

        return "LoginRequired"

    async def check_account_status(
        self, account_id, fb_uid="", cookies_str="", proxy=None, password="", two_factor_secret="", email=""
    ):
        login_identifier = str(fb_uid or email or extract_c_user_from_cookies(cookies_str) or "").strip()
        user_data_path = os.path.join(self.session_dir, str(account_id))
        os.makedirs(user_data_path, exist_ok=True)
        cleanup_profile_locks(user_data_path)

        launch_args = [
            "--disable-blink-features=AutomationControlled",
            "--no-sandbox",
            "--disable-infobars",
            "--disable-notifications",
            "--disable-dev-shm-usage",
        ]

        proxy_cfg = format_proxy(proxy)
        status = "Error"
        profile_info = {"name": "Unknown", "pages": []}
        context = None

        async with async_playwright() as p:
            try:
                context = await p.chromium.launch_persistent_context(
                    user_data_dir=user_data_path,
                    headless=self.headless,
                    user_agent=DEFAULT_USER_AGENT,
                    args=launch_args,
                    proxy=proxy_cfg,
                    viewport={"width": 1280, "height": 720},
                )
                await context.add_init_script(STEALTH_INIT_SCRIPT)

                await seed_context_cookies_if_needed(context, account_id, cookies_str, self.session_dir)
                parsed_cookies = sanitize_cookies(cookies_str)
                page = context.pages[0] if context.pages else await context.new_page()

                try:
                    await page.goto("https://www.facebook.com/", timeout=40000, wait_until="domcontentloaded")
                    try:
                        await page.wait_for_selector(
                            'div[role="feed"], div[role="navigation"], input[type="password"], input#pass',
                            timeout=7000,
                        )
                    except Exception:
                        pass
                    await asyncio.sleep(2.0)
                    await self._dismiss_cookie_banner(page)
                except Exception:
                    status = "Error"

                if status != "Error":
                    detected = await self._detect_state(page)

                    if detected == "LoginRequired" and parsed_cookies:
                        cur_ck = await context.cookies()
                        cur_c_user = next(
                            (str(c.get("value", "")).strip() for c in cur_ck if c.get("name") == "c_user" and str(c.get("value", "")).strip().isdigit()),
                            "",
                        )
                        parsed_c_user = next(
                            (str(c.get("value", "")).strip() for c in parsed_cookies if c.get("name") == "c_user" and str(c.get("value", "")).strip().isdigit()),
                            "",
                        )
                        if not cur_c_user or (parsed_c_user and parsed_c_user != cur_c_user):
                            try:
                                await context.add_cookies(parsed_cookies)
                                await page.goto("https://www.facebook.com/", timeout=40000, wait_until="domcontentloaded")
                                await asyncio.sleep(3.0)
                                await self._dismiss_cookie_banner(page)
                                detected = await self._detect_state(page)
                            except Exception:
                                pass

                    if detected == "LoginRequired" and password and str(password).strip():
                        try:
                            # কুকিজ দিয়ে লোড হওয়া আইডি/প্রোফাইল কার্ড বা ডায়ালগ পাসওয়ার্ড বক্স থাকলে আগে সেখানেই লগইন চেষ্টা
                            pass_loc = page.locator(
                                'div[role="dialog"] input[type="password"], input[type="password"], input#pass, input[name="pass"]'
                            ).first
                            if await pass_loc.count() == 0 or not await pass_loc.is_visible():
                                for cont_sel in [
                                    'div[role="button"]:has-text("Continue")',
                                    'button:has-text("Continue")',
                                    'div[data-testid="royal_login_profile"]',
                                    'div[role="dialog"] div[role="button"]:has-text("Log in")',
                                ]:
                                    c_btn = page.locator(cont_sel).first
                                    if await c_btn.count() > 0 and await c_btn.is_visible():
                                        await c_btn.click()
                                        await asyncio.sleep(2.5)
                                        break
                                detected = await self._detect_state(page)

                            if detected == "LoginRequired":
                                if await pass_loc.count() > 0 and await pass_loc.is_visible():
                                    email_loc = page.locator('input#email, input[name="email"]').first
                                    if login_identifier and await email_loc.count() > 0 and await email_loc.is_visible():
                                        if not (await email_loc.input_value() or "").strip():
                                            await email_loc.fill(login_identifier)
                                    await pass_loc.fill(str(password).strip())
                                    await asyncio.sleep(0.4)
                                    sub_btn = page.locator(
                                        'div[role="dialog"] button[type="submit"], button[name="login"], '
                                        'button#loginbutton, button[type="submit"], '
                                        'div[role="dialog"] div[role="button"]:has-text("Log in")'
                                    ).first
                                    if await sub_btn.count() > 0 and await sub_btn.is_visible():
                                        await sub_btn.click()
                                    else:
                                        await pass_loc.press("Enter")
                                    await asyncio.sleep(4.5)
                                    detected = await self._detect_state(page)

                            if detected == "LoginRequired":
                                await page.goto("https://www.facebook.com/login.php", timeout=30000, wait_until="domcontentloaded")
                                await asyncio.sleep(2.0)
                                await self._dismiss_cookie_banner(page)

                                email_loc = page.locator('input#email, input[name="email"]').first
                                if login_identifier and await email_loc.count() > 0 and await email_loc.is_visible():
                                    if not (await email_loc.input_value() or "").strip():
                                        await email_loc.fill(login_identifier)

                                pass_loc2 = page.locator('input#pass, input[name="pass"], input[type="password"]').first
                                if await pass_loc2.count() > 0 and await pass_loc2.is_visible():
                                    await pass_loc2.fill(str(password).strip())
                                    await asyncio.sleep(0.5)
                                    submit_btn = page.locator('button[name="login"], button#loginbutton, button[type="submit"]')
                                    if await submit_btn.count() > 0:
                                        await submit_btn.first.click()
                                    else:
                                        await page.keyboard.press("Enter")
                                    await asyncio.sleep(5.0)
                                    detected = await self._detect_state(page)
                        except Exception:
                            pass

                    if detected == "Checkpoint" and two_factor_secret:
                        if await self._try_2fa(page, two_factor_secret):
                            await asyncio.sleep(1.5)
                            await self._handle_save_device(page)
                            detected = await self._detect_state(page)

                    if detected == "Live":
                        await self._handle_save_device(page)
                        status = "Live"
                        profile_info = await self.extract_profile_metadata(page)
                        await self._save_fresh_cookies(context, account_id)
                    elif detected in ["Checkpoint", "Dead", "WrongPassword"]:
                        status = detected
                    else:
                        current_url = (page.url or "").lower()
                        has_pass = await self._has_visible_login_form(page)
                        status = "LoginRequired" if ("login" in current_url or has_pass) else "Error"

            except Exception as e:
                logging.exception(f"Error checking account {account_id}: {e}")
                status = "Error"
            finally:
                if context:
                    try:
                        await context.close()
                    except Exception:
                        pass
                await asyncio.sleep(0.3)

        profile_manager.update_account_status(
            account_id=str(account_id),
            new_status=status,
            profile_name=profile_info.get("name"),
            pages=None,
        )
        return status