import os
import sys
import subprocess


def ensure_playwright_browser(target_dir="pw_browsers", log_callback=None):
    """Playwright Chromium ব্রাউজার না থাকলে স্বয়ংক্রিয়ভাবে ইনস্টল করে"""
    if getattr(sys, "frozen", False):
        base_dir = os.path.dirname(sys.executable)
    else:
        base_dir = os.path.dirname(os.path.abspath(__file__))

    pw_path = os.path.join(base_dir, target_dir)
    os.makedirs(pw_path, exist_ok=True)
    os.environ["PLAYWRIGHT_BROWSERS_PATH"] = pw_path

    has_chromium = any(item.lower().startswith("chromium") for item in os.listdir(pw_path))
    if has_chromium:
        if log_callback:
            log_callback("✅ Playwright Chromium ব্রাউজার ইতিমধ্যে প্রস্তুত আছে।", "success")
        return True

    try:
        if log_callback:
            log_callback("⬇️ Playwright Chromium ব্রাউজার ডাউনলোড করা হচ্ছে...", "info")
        subprocess.run([sys.executable, "-m", "playwright", "install", "chromium"], check=True)
        if log_callback:
            log_callback("✅ Chromium ব্রাউজার সফলভাবে ইনস্টল হয়েছে!", "success")
        return True
    except Exception as e:
        if log_callback:
            log_callback(f"❌ ব্রাউজার ডাউনলোড ত্রুটি: {e}", "error")
        return False


if __name__ == "__main__":
    ok = ensure_playwright_browser(log_callback=lambda m, t: print(m))
    sys.exit(0 if ok else 1)