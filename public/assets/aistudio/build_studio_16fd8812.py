import os
import sys
import glob
import json
import shutil
import py_compile
import subprocess

# যেকোনো লোকেশন থেকে চালালেও যেন প্রোজেক্ট ফোল্ডারেই কাজ করে
os.chdir(os.path.dirname(os.path.abspath(__file__)))

from download_browser import ensure_playwright_browser

print("============================================================")
print("   ১৯-২০ Team Facebook Studio - All-in-One Setup & Builder")
print("============================================================\n")

# [1/5] প্যাকেজ ইনস্টলেশন (pip install -r requirements.txt)
print("[1/5] প্রয়োজনীয় প্যাকেজ যাচাই ও ইনস্টল করা হচ্ছে...")
if os.path.exists("requirements.txt"):
    try:
        subprocess.run(
            [sys.executable, "-m", "pip", "install", "-r", "requirements.txt"],
            check=True,
        )
        print("✅ সব প্যাকেজ ইনস্টল/আপডেট সম্পন্ন হয়েছে।\n")
    except subprocess.CalledProcessError as e:
        print(f"❌ প্যাকেজ ইনস্টলেশনে সমস্যা হয়েছে: {e}")
        sys.exit(1)
else:
    print("⚠️ requirements.txt পাওয়া যায়নি, এই ধাপ স্কিপ করা হলো।\n")

# [2/5] সব পাইথন ফাইলের সিনট্যাক্স চেক (py_compile)
print("[2/5] সব পাইথন ফাইলের (*.py) সিনট্যাক্স চেক করা হচ্ছে...")
py_files = sorted(glob.glob("*.py"))
try:
    for py_file in py_files:
        py_compile.compile(py_file, doraise=True)
    print(f"✅ মোট {len(py_files)}টি ফাইল চেক সম্পন্ন — কোনো সিনট্যাক্স এরর নেই!\n")
except py_compile.PyCompileError as e:
    print(f"❌ সিনট্যাক্স এরর পাওয়া গেছে:\n{e}")
    sys.exit(1)

# [3/5] Playwright Chromium ব্রাউজার সেটআপ (download_browser.py)
print("[3/5] Playwright Chromium ব্রাউজার সেটআপ ও যাচাই করা হচ্ছে...")
if not ensure_playwright_browser("pw_browsers", log_callback=lambda m, t: print(m)):
    print("❌ ব্রাউজার ডাউনলোড সম্পূর্ণ হয়নি। ইন্টারনেট কানেকশন চেক করুন।")
    sys.exit(1)

# [4/5] PyInstaller দিয়ে EXE বিল্ড তৈরি
print("\n[4/5] পুরোনো বিল্ড ক্লিন করে নতুন EXE তৈরি হচ্ছে...")
shutil.rmtree("dist", ignore_errors=True)
shutil.rmtree("build", ignore_errors=True)

cmd = [
    sys.executable,
    "-m",
    "PyInstaller",
    "--noconfirm",
    "--onedir",
    "--windowed",
    "--collect-all",
    "customtkinter",
    "--collect-data",
    "playwright",
    "--hidden-import",
    "openpyxl",
    "--hidden-import",
    "pyotp",
    "--hidden-import",
    "bs4",
    "--hidden-import",
    "PIL._tkinter_finder",
    "--hidden-import",
    "PIL.ImageTk",
    "--name",
    "19-20_Facebook_Studio",
    "main.py",
]

try:
    subprocess.run(cmd, check=True)
except subprocess.CalledProcessError as e:
    print(f"❌ PyInstaller বিল্ড ব্যর্থ হয়েছে: {e}")
    sys.exit(1)

dest_dir = os.path.join("dist", "19-20_Facebook_Studio")
os.makedirs(dest_dir, exist_ok=True)

dest_pw = os.path.join(dest_dir, "pw_browsers")
if os.path.exists("pw_browsers") and os.listdir("pw_browsers"):
    shutil.copytree("pw_browsers", dest_pw, dirs_exist_ok=True)
    print("✅ pw_browsers সফলভাবে EXE ফোল্ডারে কপি হয়েছে।")
else:
    print("⚠️ সতর্কতা: প্রোজেক্ট ডিরেক্টরিতে pw_browsers পাওয়া যায়নি!")

for db_file in ["accounts_db.json", "pages_db.json", "folders_db.json", "accounts.json"]:
    target_db = os.path.join(dest_dir, db_file)
    default_val = ["Main", "New IDs", "Dead-Issues"] if db_file == "folders_db.json" else []
    if not os.path.exists(db_file):
        with open(target_db, "w", encoding="utf-8") as wf:
            json.dump(default_val, wf, indent=2)
        continue
    try:
        with open(db_file, "r", encoding="utf-8") as f:
            data = json.load(f)
        if not isinstance(data, list):
            raise ValueError("Invalid JSON root type")
        if (
            db_file in ("accounts_db.json", "accounts.json")
            and len(data) == 1
            and isinstance(data[0], dict)
            and data[0].get("id") == "user_1"
            and data[0].get("email") == "your_email@example.com"
        ):
            with open(target_db, "w", encoding="utf-8") as wf:
                json.dump([], wf, indent=2)
            continue
        shutil.copy2(db_file, target_db)
    except Exception:
        print(f"⚠️ {db_file} ফাইলটি corrupted ছিল, পরিষ্কার ডিফল্ট JSON তৈরি করা হয়েছে।")
        with open(target_db, "w", encoding="utf-8") as wf:
            json.dump(default_val, wf, indent=2)

os.makedirs(os.path.join(dest_dir, "browser_sessions"), exist_ok=True)

print("\n🎉 বিল্ড সম্পূর্ণ হয়েছে! 'dist/19-20_Facebook_Studio' ফোল্ডারে অ্যাপ প্রস্তুত।")

# [5/5] অ্যাপ রান করার অপশন (EXE অথবা python main.py)
print("\n[5/5] এখন কোনটি চালু করতে চান?")
print("  [1] তৈরি হওয়া EXE চালু করুন (19-20_Facebook_Studio.exe)")
print("  [2] python main.py চালু করুন")
print("  [Enter] বের হয়ে যান")

choice = input("আপনার পছন্দ লিখুন (1 / 2 / Enter): ").strip()
if choice == "1":
    exe_name = "19-20_Facebook_Studio.exe" if sys.platform == "win32" else "19-20_Facebook_Studio"
    exe_path = os.path.join(dest_dir, exe_name)
    if os.path.exists(exe_path):
        popen_kwargs = {"cwd": dest_dir}
        if sys.platform == "win32":
            popen_kwargs["creationflags"] = subprocess.DETACHED_PROCESS | subprocess.CREATE_NO_WINDOW
        subprocess.Popen([exe_path], **popen_kwargs)
        print("🚀 টার্মিনাল ছাড়া EXE চালু করা হয়েছে!")
    else:
        print(f"❌ ফাইল পাওয়া যায়নি: {exe_path}")
elif choice == "2":
    print("🚀 টার্মিনাল ছাড়া অ্যাপ চালু হচ্ছে...")
    py_exec = sys.executable
    popen_kwargs = {}
    if sys.platform == "win32":
        pyw_candidate = os.path.join(os.path.dirname(sys.executable), "pythonw.exe")
        if os.path.exists(pyw_candidate):
            py_exec = pyw_candidate
        popen_kwargs["creationflags"] = subprocess.DETACHED_PROCESS | subprocess.CREATE_NO_WINDOW
    subprocess.Popen([py_exec, "main.py"], **popen_kwargs)