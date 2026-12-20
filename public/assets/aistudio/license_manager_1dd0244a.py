import os
import io
import csv
import subprocess
import requests
from datetime import datetime

# আপনার পাবলিশ করা গুগল শিটের লাইভ CSV লিঙ্ক
SHEET_CSV_URL = "https://docs.google.com/spreadsheets/d/e/2PACX-1vTVIRVlhygSmZfvxycxccIbDLO8gKbkF_4c6_X9mYz8lkYoT1Ojmnv5Q2e9OmN5r21W_Hy-jPSWD3gG/pub?output=csv"


class LicenseManager:
    @staticmethod
    def get_hardware_id():
        """উইন্ডোজ পিসির মাদারবোর্ড UUID বা ড্রাইভ সিরিয়াল থেকে ইউনিক HWID তৈরি করে"""
        if os.name == "nt":
            startupinfo = subprocess.STARTUPINFO()
            startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW

            # ১. PowerShell দিয়ে উইন্ডোজ ১০/১১ এর UUID রিড
            try:
                ps_cmd = 'powershell -NoProfile -Command "(Get-CimInstance -Class Win32_ComputerSystemProduct).UUID"'
                uuid_val = subprocess.check_output(
                    ps_cmd, shell=True, startupinfo=startupinfo, stderr=subprocess.DEVNULL
                ).decode(errors="ignore").strip()
                if uuid_val and len(uuid_val) > 10 and "error" not in uuid_val.lower():
                    return uuid_val
            except Exception:
                pass

            # ২. WMIC ফলব্যাক
            try:
                out = subprocess.check_output(
                    "wmic csproduct get uuid", shell=True, startupinfo=startupinfo, stderr=subprocess.DEVNULL
                ).decode(errors="ignore").splitlines()
                for line in out[1:]:
                    val = line.strip()
                    if len(val) > 4:
                        return val
            except Exception:
                pass

            # ৩. সি ড্রাইভ ভলিউম সিরিয়াল ফলব্যাক
            try:
                out = subprocess.check_output(
                    "vol c:", shell=True, startupinfo=startupinfo, stderr=subprocess.DEVNULL
                ).decode(errors="ignore")
                if "Serial Number is" in out:
                    serial = out.split("Serial Number is")[-1].splitlines()[0].strip()
                    if serial:
                        return f"DISK-{serial}"
            except Exception:
                pass

        return "HWID-DEFAULT-DEV"

    @staticmethod
    def _parse_expiry_date(date_str):
        for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%Y/%m/%d", "%m/%d/%Y"):
            try:
                return datetime.strptime(date_str.strip(), fmt).date()
            except ValueError:
                continue
        return None

    @staticmethod
    def check_license_online():
        """গুগল শিট থেকে HWID, Status ও Expiry Date ভেরিফাই করে"""
        my_hwid = LicenseManager.get_hardware_id().strip().lower()

        try:
            sep = "&" if "?" in SHEET_CSV_URL else "?"
            fresh_url = f"{SHEET_CSV_URL}{sep}_t={int(datetime.now().timestamp())}"
            res = requests.get(
                fresh_url,
                timeout=10,
                headers={"Cache-Control": "no-cache", "User-Agent": "Mozilla/5.0"},
            )
            if res.status_code != 200:
                return False, "সার্ভার এরর! ইন্টারনেট কানেকশন চেক করুন।", my_hwid, ""

            res.encoding = "utf-8"
            reader = csv.DictReader(io.StringIO(res.text))
            today = datetime.now().date()

            for raw_row in reader:
                row = {str(k).strip().lower(): str(v).strip() for k, v in raw_row.items() if k}
                sheet_hwid = row.get("hwid", "").lower()
                status = row.get("status", "").lower()
                expiry = row.get("expiry_date", "")

                if sheet_hwid == my_hwid:
                    if status != "active":
                        return False, f"ডিভাইসটি নিষ্ক্রিয় করা আছে (Status: {status})", my_hwid, expiry

                    if expiry and expiry.lower() != "lifetime":
                        exp_date = LicenseManager._parse_expiry_date(expiry)
                        if exp_date:
                            if today > exp_date:
                                return False, f"লাইসেন্সের মেয়াদ শেষ হয়ে গেছে ({expiry})", my_hwid, expiry
                            days_left = (exp_date - today).days
                            return True, f"সক্রিয় ({days_left} দিন বাকি)", my_hwid, expiry
                        return True, "সক্রিয়", my_hwid, expiry

                    return True, "আজীবন লাইসেন্স", my_hwid, "Lifetime"

            return False, "এই ডিভাইসটি রেজিস্টার করা নেই!", my_hwid, "Unregistered"

        except Exception as e:
            return False, f"কানেকশন এরর: {str(e)}", my_hwid, ""