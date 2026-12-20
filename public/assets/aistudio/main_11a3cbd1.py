import os
import sys
import io
import gc
import time
import asyncio
import threading
import multiprocessing
import ctypes
import traceback
from concurrent.futures import ThreadPoolExecutor, as_completed
import requests
import pandas as pd
import customtkinter as ctk
import tkinter as tk
from tkinter import messagebox, filedialog, simpledialog

try:
    from PIL import Image
except ImportError:
    Image = None

import profile_manager
from utils import (
    get_thread_event_loop,
    safely_close_loop,
    natural_sort_key,
    get_next_profile_number,
    setup_playwright_env,
    append_textbox_line,
    auto_trim_log_files,
)
from license_manager import LicenseManager
from competitor_tracker_bot import FacebookStudioApp
from login_bot import FacebookLoginBot
from profile_updater_bot import FacebookProfileUpdater, FacebookPageCreatorPopup
from account_checker import FacebookAccountChecker
from concurrency_runner import MultiProfileRunner
from page_fetcher import fetch_real_pages_from_profile
from reels_commenter_bot import open_reels_commenter_popup
from auto_reply_bot import AutoReplyEngine

_global_mutex = None


def global_exception_handler(exc_type, exc_value, exc_tb):
    tb_lines = traceback.extract_tb(exc_tb)
    error_details = [
        f" 📁 File: {fn} | 🔢 Line: {ln} | ⚙️ Func: {func}()\n 📝 Code: {line}"
        for fn, ln, func, line in tb_lines
    ]
    full_error_msg = (
        "\n[DETAILED CRASH TRACER] ❌\n"
        + "\n".join(error_details)
        + f"\n🔥 Error Type: {exc_type.__name__}\n🚨 Error Message: {exc_value}\n"
    )
    try:
        target = sys.stderr if sys.stderr is not None else sys.__stderr__
        if target is not None:
            target.write(full_error_msg)
            target.flush()
    except Exception:
        pass


sys.excepthook = global_exception_handler

ctk.set_appearance_mode("Dark")
ctk.set_default_color_theme("blue")


class NineteenTwentyTeamApp(ctk.CTk):
    def __init__(self, license_info=None):
        super().__init__()
        self.license_info = license_info or {"expiry": "Lifetime", "status": "Active"}
        self.title("১৯-২০ Team - Enterprise Anti-Detect & Automation Studio v3.0.5")
        self.geometry("1400x880")
        self.minsize(1150, 750)
        self.configure(fg_color="#0a0d12")
        self.protocol("WM_DELETE_WINDOW", self.on_close_application)

        self.login_bot = FacebookLoginBot()
        self.profile_updater = FacebookProfileUpdater()
        self.competitor_tracker = FacebookStudioApp(self)
        self.concurrent_runner = MultiProfileRunner(max_threads=5)
        self.reels_popup = None
        self.page_creator_popup = None

        self.browser_limit_var = tk.StringVar(value="5")
        self.selected_folder_var = tk.StringVar(value="All")
        self.selected_bot_var = tk.StringVar(value="Reels Commenter")
        self.bot_search_var = tk.StringVar(value="")

        self.selected_account_ids = set()
        self.checkbox_vars = {}
        self.status_labels = {}
        self.active_running_profiles = set()
        self._profiles_lock = threading.RLock()
        self.current_page = "Automation Bots"
        self.stop_all_flag = False
        self.is_auto_reply_running = False
        self.is_loading_conversations = False
        self._chat_avatar_images = []
        self.auto_reply_chat_items = {}
        self.log_history = []
        self._log_lock = threading.Lock()

        self.setup_top_navbar()
        self.setup_body()
        self.setup_bottom_statusbar()

        self.log_message(
            f"[System] প্ল্যাটফর্ম সক্রিয় হয়েছে। লাইসেন্স মেয়াদ: {self.license_info.get('expiry')}",
            "success",
        )

    def _get_max_workers(self, default=3):
        try:
            return max(1, int(str(self.browser_limit_var.get()).strip()))
        except (ValueError, TypeError):
            return default

    def _is_profile_active(self, aid):
        with self._profiles_lock:
            return str(aid) in self.active_running_profiles

    def _try_acquire_profile(self, aid):
        sid = str(aid)
        with self._profiles_lock:
            if sid in self.active_running_profiles:
                return False
            self.active_running_profiles.add(sid)
            return True

    def _release_profile(self, aid):
        with self._profiles_lock:
            self.active_running_profiles.discard(str(aid))

    def _active_profiles_snapshot(self):
        with self._profiles_lock:
            return set(self.active_running_profiles)

    def on_close_application(self):
        self.stop_all_flag = True
        try:
            self.concurrent_runner.stop_batch()
        except Exception:
            pass
        try:
            self.competitor_tracker.stop()
        except Exception:
            pass
        try:
            AutoReplyEngine.stop()
        except Exception:
            pass
        try:
            if self.reels_popup and self.reels_popup.winfo_exists():
                self.reels_popup.engine.stop()
        except Exception:
            pass
        try:
            if self.page_creator_popup and self.page_creator_popup.winfo_exists():
                self.page_creator_popup.stop_process()
                self.page_creator_popup.engine.stop()
        except Exception:
            pass
        global _global_mutex
        if _global_mutex and sys.platform == "win32":
            try:
                ctypes.windll.kernel32.CloseHandle(_global_mutex)
            except Exception:
                pass
        self.destroy()
        os._exit(0)

    def trigger_global_stop(self):
        self.stop_all_flag = True
        self.is_auto_reply_running = False
        self.is_loading_conversations = False
        self.log_message("🛑 গ্লোবাল স্টপ সক্রিয় করা হয়েছে!", "error")
        try:
            self.concurrent_runner.stop_batch()
        except Exception:
            pass
        try:
            self.competitor_tracker.stop()
        except Exception:
            pass
        try:
            AutoReplyEngine.stop()
        except Exception:
            pass
        try:
            if self.reels_popup and self.reels_popup.winfo_exists():
                self.reels_popup.stop_campaign()
        except Exception:
            pass
        try:
            if self.page_creator_popup and self.page_creator_popup.winfo_exists():
                self.page_creator_popup.stop_process()
        except Exception:
            pass
        try:
            if hasattr(self, "btn_run_auto_reply") and self.btn_run_auto_reply.winfo_exists():
                self.btn_run_auto_reply.configure(state="normal", text="🚀 SUBMIT & RUN AUTO REPLY BOT")
        except Exception:
            pass
        try:
            if hasattr(self, "btn_load_conversations") and self.btn_load_conversations.winfo_exists():
                self.btn_load_conversations.configure(state="normal", text="⟳ Load Conversations")
        except Exception:
            pass
        messagebox.showinfo("Stop Executed", "চলমান সব প্রসেস থামিয়ে দেওয়া হয়েছে।")

    def clean_cache_action(self):
        has_active_browser = bool(self._active_profiles_snapshot())
        reels_busy = bool(self.reels_popup and self.reels_popup.winfo_exists() and self.reels_popup.engine.is_running)
        creator_busy = bool(self.page_creator_popup and self.page_creator_popup.winfo_exists() and self.page_creator_popup.is_running)
        if (
            has_active_browser
            or self.is_auto_reply_running
            or self.is_loading_conversations
            or self.competitor_tracker.is_tracking
            or reels_busy
            or creator_busy
        ):
            messagebox.showwarning(
                "ব্রাউজার চালু আছে",
                "ব্রাউজার বা বট চলাকালীন ক্যাশ ক্লিন করলে সেশন নষ্ট হতে পারে। আগে Stop বা ব্রাউজারগুলো বন্ধ করুন!",
            )
            return
        freed = profile_manager.clean_cache_storage()
        gc.collect()
        self.log_message(f"🧹 ক্যাশ ক্লিন সম্পন্ন: {freed} MB স্পেস ফ্রি হয়েছে!", "success")
        messagebox.showinfo("Cache Cleaned", f"সফলভাবে {freed} MB অপ্রয়োজনীয় ক্যাশ মুছে ফেলা হয়েছে।")

    def _replay_logs(self, textbox):
        try:
            if not textbox or not textbox.winfo_exists():
                return
            with self._log_lock:
                snapshot = list(self.log_history)
            if snapshot:
                textbox.configure(state="normal")
                textbox.delete("1.0", "end")
                textbox.insert("end", "".join(snapshot))
                textbox.see("end")
                textbox.configure(state="disabled")
        except Exception:
            pass

    def log_message(self, text, tag="info"):
        prefix = "[INFO] "
        if tag == "success":
            prefix = "[SUCCESS] 🟢 "
        elif tag == "warning":
            prefix = "[WARNING] 🟡 "
        elif tag == "error":
            prefix = "[ERROR] 🔴 "
        line = f"{prefix}{text}\n"
        with self._log_lock:
            self.log_history.append(line)
            if len(self.log_history) > 350:
                self.log_history = self.log_history[-350:]

        def _log():
            for attr in ["console_log", "auto_reply_console"]:
                if hasattr(self, attr) and getattr(self, attr).winfo_exists():
                    try:
                        append_textbox_line(getattr(self, attr), line, max_lines=350)
                    except Exception:
                        pass

        try:
            self.after(0, _log)
        except Exception:
            pass

    def safe_update_status(self, aid, text, color):
        def _apply():
            if aid in self.status_labels and self.status_labels[aid].winfo_exists():
                try:
                    self.status_labels[aid].configure(text=text, text_color=color)
                except Exception:
                    pass

        try:
            self.after(0, _apply)
        except Exception:
            pass

    def setup_top_navbar(self):
        self.top_bar = ctk.CTkFrame(self, height=45, fg_color="#11151c", corner_radius=0)
        self.top_bar.pack(side="top", fill="x")

        left_actions = [
            ("+ Profile", "#238636", self.open_add_profile_dialog),
            ("📁 Bulk Import", "#1f6feb", self.trigger_bulk_import),
            ("📋 Paste Bulk", "#8957e5", self.open_bulk_manual_dialog),
            ("🧹 Clean Cache", "#30363d", self.clean_cache_action),
            ("🛑 Stop", "#da3633", self.trigger_global_stop),
            ("⟳ Reload", "#1c2128", self.refresh_active_view),
        ]
        for text, color, cmd in left_actions:
            ctk.CTkButton(
                self.top_bar,
                text=text,
                height=28,
                width=92,
                fg_color=color,
                hover_color="#30363d" if color == "#1c2128" else "#b62324" if color == "#da3633" else "#2ea043",
                font=ctk.CTkFont(size=11, weight="bold"),
                command=cmd,
            ).pack(side="left", padx=3, pady=8)

        exp_val = self.license_info.get("expiry", "N/A")
        self.badge_expiry = ctk.CTkLabel(
            self.top_bar,
            text=f"Exp: {exp_val}",
            fg_color="#21262d",
            text_color="#3fb950",
            corner_radius=6,
            padx=12,
            font=ctk.CTkFont(size=11, weight="bold"),
        )
        self.badge_expiry.pack(side="right", padx=(5, 15), pady=8)

    def setup_body(self):
        self.body_frame = ctk.CTkFrame(self, fg_color="transparent")
        self.body_frame.pack(fill="both", expand=True)

        self.setup_sidebar()

        self.view_container = ctk.CTkFrame(self.body_frame, fg_color="transparent")
        self.view_container.pack(side="right", fill="both", expand=True, padx=10, pady=8)

        self.show_automation_bots_view()

    def setup_sidebar(self):
        self.sidebar = ctk.CTkFrame(self.body_frame, width=220, fg_color="#11151c", corner_radius=0)
        self.sidebar.pack(side="left", fill="y")

        logo_frame = ctk.CTkFrame(self.sidebar, fg_color="transparent")
        logo_frame.pack(fill="x", padx=15, pady=15)
        ctk.CTkLabel(
            logo_frame,
            text="১৯-২০",
            font=ctk.CTkFont(size=14, weight="bold"),
            fg_color="#1f6feb",
            corner_radius=8,
            width=42,
            height=35,
        ).pack(side="left", padx=(0, 8))
        ctk.CTkLabel(
            logo_frame, text="১৯-২০ Team", font=ctk.CTkFont(size=16, weight="bold"), text_color="#f0f6fc"
        ).pack(side="left")

        self.sidebar_buttons = {}
        menu_items = [
            ("📊 Dashboard", "Dashboard", self.show_dashboard_view),
            ("👤 Profile Manager", "Profile Manager", self.show_profile_manager_view),
            ("📄 Page Manager", "Page Manager", self.show_page_manager_view),
            ("💬 Auto Reply", "Auto Reply", self.show_auto_reply_view),
            ("🤖 Automation Bots", "Automation Bots", self.show_automation_bots_view),
        ]
        for text, key, cmd in menu_items:
            btn = ctk.CTkButton(
                self.sidebar,
                text=text,
                anchor="w",
                fg_color="transparent",
                hover_color="#1c2128",
                height=38,
                font=ctk.CTkFont(size=12),
                command=cmd,
            )
            btn.pack(fill="x", padx=10, pady=2)
            self.sidebar_buttons[key] = btn

    def highlight_menu(self, active_key):
        for key, btn in self.sidebar_buttons.items():
            btn.configure(fg_color="#1f6feb" if key == active_key else "transparent")

    # ==================== AUTOMATION BOTS VIEW ====================
    def show_automation_bots_view(self):
        self.current_page = "Automation Bots"
        self.highlight_menu("Automation Bots")

        for widget in self.view_container.winfo_children():
            widget.destroy()

        self.scroll_area = ctk.CTkScrollableFrame(self.view_container, fg_color="transparent")
        self.scroll_area.pack(fill="both", expand=True)

        filter_bar = ctk.CTkFrame(self.scroll_area, fg_color="#11151c", corner_radius=8, height=50)
        filter_bar.pack(fill="x", pady=(0, 12), padx=2)

        search_entry = ctk.CTkEntry(
            filter_bar,
            placeholder_text="🔍 Search bots...",
            textvariable=self.bot_search_var,
            width=280,
            height=32,
            fg_color="#0d1117",
            border_color="#30363d",
        )
        search_entry.pack(side="left", padx=10, pady=8)

        bots = [
            {
                "title": "Facebook Reels Auto Comment & Hijack Pro",
                "desc": "Automated reels commenting, auto-liking, rotation & top comment hijacking.",
                "status": "Active",
                "tag": "VIRAL SPY",
                "color": "#ff2a6d",
                "cmd": self.open_reels_studio,
            },
            {
                "title": "Meta Business Suite Video & Story Studio",
                "desc": "Switches pages per folder, opens Meta Business Suite, and bulk uploads videos & stories with text, title & links.",
                "status": "Active",
                "tag": "META STUDIO",
                "color": "#d29922",
                "cmd": self.open_competitor_tracker_dialog,
            },
            {
                "title": "Facebook Bulk Page Creator & Updater",
                "desc": "Multi-threaded bulk Facebook page creator with folder selection, custom pic & bio setup.",
                "status": "Active",
                "tag": "PAGE STUDIO",
                "color": "#8957e5",
                "cmd": self.open_page_creator_studio,
            },
            {
                "title": "Facebook Bulk ID Login Studio",
                "desc": "High-speed multi-account browser launcher with 2FA OTP auto-fill.",
                "status": "Active",
                "tag": "CORE",
                "color": "#1f6feb",
                "cmd": self.trigger_multi_browser_login,
            },
            {
                "title": "Facebook Account Health Checker",
                "desc": "Checks Live, Checkpoint, or Dead status across folders and auto-routes issues.",
                "status": "Active",
                "tag": "UTILITY",
                "color": "#238636",
                "cmd": self.trigger_check_all,
            },
            {
                "title": "Facebook Auto Reply & Broadcast",
                "desc": "Profile & Page inbox auto-reply and broadcast messaging studio.",
                "status": "Active",
                "tag": "MESSENGER",
                "color": "#0088cc",
                "cmd": self.show_auto_reply_view,
            },
        ]

        grid_frame = ctk.CTkFrame(self.scroll_area, fg_color="transparent")
        grid_frame.pack(fill="x", pady=(0, 10))
        grid_frame.grid_columnconfigure((0, 1), weight=1)

        def render_bots(*args):
            if not grid_frame.winfo_exists():
                return
            for w in grid_frame.winfo_children():
                w.destroy()
            q = self.bot_search_var.get().strip().lower()
            filtered = [
                b for b in bots
                if not q or q in b["title"].lower() or q in b["desc"].lower() or q in b["tag"].lower()
            ]
            row_idx, col_idx = 0, 0
            for bot in filtered:
                card = self.create_bot_card(grid_frame, bot)
                card.grid(row=row_idx, column=col_idx, sticky="nsew", padx=6, pady=6)
                col_idx += 1
                if col_idx > 1:
                    col_idx = 0
                    row_idx += 1

        render_bots()
        search_entry.bind("<KeyRelease>", render_bots)

        log_panel = ctk.CTkFrame(
            self.scroll_area, fg_color="#11151c", corner_radius=8, border_width=1, border_color="#30363d"
        )
        log_panel.pack(fill="x", pady=(10, 10))

        log_head = ctk.CTkFrame(log_panel, fg_color="transparent")
        log_head.pack(fill="x", padx=12, pady=(8, 4))
        ctk.CTkLabel(
            log_head, text="📟 Real-Time Execution & Activity Console", font=ctk.CTkFont(size=12, weight="bold")
        ).pack(side="left")
        ctk.CTkButton(
            log_head,
            text="Clear",
            width=45,
            height=20,
            fg_color="#21262d",
            font=ctk.CTkFont(size=10),
            command=lambda: [
                self.console_log.configure(state="normal"),
                self.console_log.delete("1.0", "end"),
                self.console_log.configure(state="disabled"),
            ],
        ).pack(side="right")

        self.console_log = ctk.CTkTextbox(
            log_panel, height=130, font=ctk.CTkFont(family="Consolas", size=11), fg_color="#0a0d12"
        )
        self.console_log.pack(fill="both", expand=True, padx=12, pady=(0, 10))
        self.console_log.configure(state="disabled")
        self._replay_logs(self.console_log)

    def create_bot_card(self, parent, bot_info):
        card = ctk.CTkFrame(parent, fg_color="#11151c", corner_radius=8, border_width=1, border_color="#21262d")
        top_row = ctk.CTkFrame(card, fg_color="transparent")
        top_row.pack(fill="x", padx=12, pady=(10, 4))
        ctk.CTkLabel(
            top_row,
            text=bot_info["tag"],
            fg_color="#1c2128",
            text_color="#58a6ff",
            corner_radius=4,
            padx=6,
            font=ctk.CTkFont(size=9, weight="bold"),
        ).pack(side="left")
        ctk.CTkLabel(
            top_row,
            text=f"● {bot_info['status']}",
            text_color="#3fb950",
            font=ctk.CTkFont(size=10, weight="bold"),
        ).pack(side="right")

        ctk.CTkLabel(card, text=bot_info["title"], font=ctk.CTkFont(size=13, weight="bold"), anchor="w").pack(
            fill="x", padx=12, pady=(4, 2)
        )
        ctk.CTkLabel(
            card,
            text=bot_info["desc"],
            font=ctk.CTkFont(size=10),
            text_color="#8b949e",
            wraplength=480,
            justify="left",
            anchor="w",
        ).pack(fill="x", padx=12, pady=(0, 10))

        btm_row = ctk.CTkFrame(card, fg_color="transparent")
        btm_row.pack(fill="x", padx=12, pady=(5, 10))
        ctk.CTkButton(
            btm_row,
            text="▶ Run Bot",
            width=100,
            height=28,
            fg_color=bot_info["color"],
            hover_color="#3fb950",
            font=ctk.CTkFont(size=11, weight="bold"),
            command=bot_info["cmd"],
        ).pack(side="right")
        return card

    def open_reels_studio(self):
        if self.reels_popup and self.reels_popup.winfo_exists():
            try:
                self.reels_popup.update_pages_list(self.reels_popup.folder_opt.get())
            except Exception:
                pass
            self.reels_popup.deiconify()
            self.reels_popup.lift()
            return
        self.reels_popup = open_reels_commenter_popup(self)

    def open_page_creator_studio(self):
        if self.page_creator_popup and self.page_creator_popup.winfo_exists():
            self.page_creator_popup.deiconify()
            self.page_creator_popup.lift()
            return
        cur_folder = self.selected_folder_var.get()
        selected = (
            list(self.selected_account_ids)
            if self.selected_account_ids
            else [str(a.get("id")) for a in profile_manager.load_accounts_by_folder(cur_folder)]
        )
        if hasattr(self.profile_updater, "open_studio_popup"):
            try:
                self.page_creator_popup = self.profile_updater.open_studio_popup(
                    master=self, selected_accounts=selected, initial_folder=cur_folder
                )
            except TypeError:
                self.page_creator_popup = self.profile_updater.open_studio_popup(
                    master=self, selected_accounts=selected
                )
        else:
            self.page_creator_popup = FacebookPageCreatorPopup(
                master=self, selected_accounts=selected, initial_folder=cur_folder
            )

    def open_competitor_tracker_dialog(self):
        try:
            if not self.competitor_tracker.winfo_exists():
                self.competitor_tracker = FacebookStudioApp(self)
            self.competitor_tracker.load_accounts_to_dropdown()
            self.competitor_tracker.deiconify()
            self.competitor_tracker.lift()
        except Exception as e:
            messagebox.showerror("Error", f"Meta Video & Story Studio চালু করতে সমস্যা: {e}")

    def run_selected_quick_bot(self):
        chosen = self.selected_bot_var.get()
        if chosen in ("Meta Video & Story", "Competitor Tracker"):
            self.open_competitor_tracker_dialog()
        elif chosen == "Reels Commenter":
            self.open_reels_studio()
        elif chosen == "Page Creator":
            self.open_page_creator_studio()
        elif chosen == "Bulk Login":
            self.trigger_multi_browser_login()
        elif chosen == "Account Checker":
            self.trigger_check_all()
        elif chosen == "Auto Reply":
            self.show_auto_reply_view()

    # ==================== AUTO REPLY VIEW ====================
    def show_auto_reply_view(self):
        self.current_page = "Auto Reply"
        self.highlight_menu("Auto Reply")
        for widget in self.view_container.winfo_children():
            widget.destroy()

        main_layout = ctk.CTkFrame(self.view_container, fg_color="transparent")
        main_layout.pack(fill="both", expand=True)
        main_layout.grid_columnconfigure((0, 1, 2), weight=1)
        main_layout.grid_rowconfigure(0, weight=1)

        id_frame = ctk.CTkFrame(main_layout, fg_color="#11151c", corner_radius=8, border_width=1, border_color="#21262d")
        id_frame.grid(row=0, column=0, sticky="nsew", padx=4, pady=4)

        id_head = ctk.CTkFrame(id_frame, fg_color="transparent")
        id_head.pack(fill="x", padx=10, pady=8)
        self.id_master_chk_var = tk.BooleanVar(value=True)
        ctk.CTkCheckBox(
            id_head,
            text="Connected FB IDs",
            variable=self.id_master_chk_var,
            font=ctk.CTkFont(size=12, weight="bold"),
            command=self.toggle_all_ids_auto_reply,
        ).pack(side="left")

        folder_row = ctk.CTkFrame(id_frame, fg_color="transparent")
        folder_row.pack(fill="x", padx=10, pady=6)
        ctk.CTkLabel(folder_row, text="📁", font=ctk.CTkFont(size=11, weight="bold")).pack(side="left", padx=(0, 4))
        all_f = ["All"] + profile_manager.get_all_folders()
        self.auto_reply_folder_var = tk.StringVar(value="All")
        ctk.CTkComboBox(
            folder_row,
            values=all_f,
            variable=self.auto_reply_folder_var,
            width=150,
            height=28,
            command=lambda val: [self.auto_reply_folder_var.set(val), self.reload_auto_reply_accounts()],
        ).pack(side="left")

        ctk.CTkButton(
            id_frame, text="➔ Fetch Pages", fg_color="#1f6feb", height=32, command=self.fetch_pages_for_selected_accounts
        ).pack(fill="x", padx=10, pady=5)
        self.id_scroll_box = ctk.CTkScrollableFrame(id_frame, fg_color="#0a0d12")
        self.id_scroll_box.pack(fill="both", expand=True, padx=10, pady=5)

        page_frame = ctk.CTkFrame(main_layout, fg_color="#11151c", corner_radius=8, border_width=1, border_color="#21262d")
        page_frame.grid(row=0, column=1, sticky="nsew", padx=4, pady=4)
        page_head = ctk.CTkFrame(page_frame, fg_color="transparent")
        page_head.pack(fill="x", padx=10, pady=8)
        self.page_master_chk_var = tk.BooleanVar(value=True)
        ctk.CTkCheckBox(
            page_head,
            text="Pages List",
            variable=self.page_master_chk_var,
            font=ctk.CTkFont(size=12, weight="bold"),
            command=self.toggle_all_pages_auto_reply,
        ).pack(side="left")
        self.btn_load_conversations = ctk.CTkButton(
            page_frame, text="⟳ Load Conversations", fg_color="#21262d", height=32, command=self.load_conversations_for_selected
        )
        self.btn_load_conversations.pack(fill="x", padx=10, pady=5)
        self.page_scroll_box = ctk.CTkScrollableFrame(page_frame, fg_color="#0a0d12")
        self.page_scroll_box.pack(fill="both", expand=True, padx=10, pady=5)

        conv_frame = ctk.CTkFrame(main_layout, fg_color="#11151c", corner_radius=8, border_width=1, border_color="#21262d")
        conv_frame.grid(row=0, column=2, sticky="nsew", padx=4, pady=4)
        ctk.CTkLabel(conv_frame, text="Auto Reply Bots & Broadcast", font=ctk.CTkFont(size=12, weight="bold")).pack(
            anchor="w", padx=10, pady=8
        )

        limit_row = ctk.CTkFrame(conv_frame, fg_color="transparent")
        limit_row.pack(fill="x", padx=10, pady=2)
        ctk.CTkLabel(
            limit_row, text="প্রতি আইডি/পেইজ মেসেজ লিমিট:", font=ctk.CTkFont(size=10), text_color="#8b949e"
        ).pack(side="left")
        ctk.CTkButton(
            limit_row,
            text="↺ Reset Sent",
            width=74,
            height=22,
            fg_color="#21262d",
            hover_color="#30363d",
            font=ctk.CTkFont(size=9),
            command=self.reset_auto_reply_sent_history,
        ).pack(side="right", padx=(4, 0))
        self.per_account_limit_entry = ctk.CTkEntry(limit_row, width=56, height=24, justify="center")
        self.per_account_limit_entry.insert(0, "10")
        self.per_account_limit_entry.pack(side="right", padx=4)
        self.per_account_limit_entry.bind(
            "<KeyRelease>",
            lambda _e: (
                self.lbl_limit_conv.configure(text=self.per_account_limit_entry.get().strip() or "10")
                if hasattr(self, "lbl_limit_conv") and self.lbl_limit_conv.winfo_exists()
                else None
            ),
        )

        threads_row = ctk.CTkFrame(conv_frame, fg_color="transparent")
        threads_row.pack(fill="x", padx=10, pady=2)
        ctk.CTkLabel(
            threads_row, text="ওপেন থ্রেড (Threads):", font=ctk.CTkFont(size=10), text_color="#8b949e"
        ).pack(side="left")
        ctk.CTkButton(
            threads_row,
            text="☑ All / Clear",
            width=78,
            height=22,
            fg_color="#21262d",
            hover_color="#30363d",
            font=ctk.CTkFont(size=9),
            command=self.toggle_select_all_chats_auto_reply,
        ).pack(side="right", padx=(4, 0))
        self.auto_reply_threads_entry = ctk.CTkEntry(threads_row, width=56, height=24, justify="center")
        self.auto_reply_threads_entry.insert(0, "2")
        self.auto_reply_threads_entry.pack(side="right", padx=4)

        counters_row = ctk.CTkFrame(conv_frame, fg_color="transparent")
        counters_row.pack(fill="x", padx=10, pady=4)
        counters_row.grid_columnconfigure((0, 1, 2), weight=1)

        def make_counter_box(parent, col, title, val):
            box = ctk.CTkFrame(parent, fg_color="#161b22", corner_radius=6)
            box.grid(row=0, column=col, sticky="nsew", padx=2)
            ctk.CTkLabel(box, text=title, font=ctk.CTkFont(size=9), text_color="#8b949e").pack(pady=(4, 0))
            lbl = ctk.CTkLabel(box, text=val, font=ctk.CTkFont(size=13, weight="bold"))
            lbl.pack(pady=(0, 4))
            return lbl

        self.lbl_total_conv = make_counter_box(counters_row, 0, "TOTAL CONV", "0")
        self.lbl_selected_conv = make_counter_box(counters_row, 1, "SELECTED", "0")
        self.lbl_limit_conv = make_counter_box(counters_row, 2, "LIMIT", "10")

        self.chat_scroll_box = ctk.CTkScrollableFrame(conv_frame, height=130, fg_color="#0a0d12")
        self.chat_scroll_box.pack(fill="x", padx=10, pady=2)
        ctk.CTkLabel(
            self.chat_scroll_box,
            text="রিয়েল চ্যাট ও প্রোফাইল পিক লোড করতে 'Load Conversations' চাপুন...",
            text_color="#8b949e",
            font=ctk.CTkFont(size=10),
        ).pack(pady=10)

        ctk.CTkLabel(
            conv_frame, text="Auto Reply / Broadcast Message:", font=ctk.CTkFont(size=10), text_color="#8b949e", anchor="w"
        ).pack(fill="x", padx=10, pady=(4, 2))
        self.broadcast_textbox = ctk.CTkTextbox(conv_frame, height=55, font=ctk.CTkFont(size=11), fg_color="#0a0d12")
        self.broadcast_textbox.pack(fill="x", padx=10, pady=2)
        self.broadcast_textbox.insert("1.0", "হ্যালো! আমাদের সার্ভিস সম্পর্কে বিস্তারিত জানতে ভিজিট করুন: https://...")

        self.bg_mode_var = tk.BooleanVar(value=False)
        ctk.CTkSwitch(
            conv_frame,
            text="Background mode (অন থাকলে ব্যাকএন্ডে পাঠাবে, অফ থাকলে উইন্ডো খুলে পাঠাবে)",
            variable=self.bg_mode_var,
            font=ctk.CTkFont(size=10),
        ).pack(anchor="w", padx=10, pady=4)

        ar_btn_row = ctk.CTkFrame(conv_frame, fg_color="transparent")
        ar_btn_row.pack(fill="x", padx=10, pady=4)
        self.btn_run_auto_reply = ctk.CTkButton(
            ar_btn_row,
            text="🚀 SUBMIT & RUN AUTO REPLY BOT",
            fg_color="#8957e5",
            hover_color="#a371f7",
            height=34,
            font=ctk.CTkFont(size=11, weight="bold"),
            command=self.trigger_auto_reply_broadcast,
        )
        self.btn_run_auto_reply.pack(side="left", fill="x", expand=True, padx=(0, 4))

        self.btn_stop_auto_reply = ctk.CTkButton(
            ar_btn_row,
            text="🛑 Stop",
            width=75,
            height=34,
            fg_color="#da3633",
            hover_color="#b62324",
            font=ctk.CTkFont(size=11, weight="bold"),
            command=self.stop_auto_reply_campaign,
        )
        self.btn_stop_auto_reply.pack(side="right")

        self.auto_reply_console = ctk.CTkTextbox(
            conv_frame, height=110, font=ctk.CTkFont(family="Consolas", size=10), fg_color="#0a0d12"
        )
        self.auto_reply_console.pack(fill="both", expand=True, padx=10, pady=(4, 6))
        self.auto_reply_console.configure(state="disabled")
        self._replay_logs(self.auto_reply_console)

        self.auto_reply_page_vars = {}
        self.auto_reply_chat_vars = {}
        self.auto_reply_chat_items = {}
        threading.Thread(target=self.populate_auto_reply_data_async, daemon=True).start()

    def _render_auto_reply_pages_list(self, saved_pages, accounts_name_map):
        if not hasattr(self, "page_scroll_box") or not self.page_scroll_box.winfo_exists():
            return
        for w in self.page_scroll_box.winfo_children():
            w.destroy()
        self.auto_reply_page_vars = {}
        if not saved_pages:
            ctk.CTkLabel(self.page_scroll_box, text="কোনো পেজ পাওয়া যায়নি।", text_color="#8b949e").pack(pady=10)
            return

        name_counts = {}
        for p in saved_pages:
            pn = p.get("page_name")
            if pn:
                name_counts[pn] = name_counts.get(pn, 0) + 1

        for p in saved_pages:
            pname = p.get("page_name")
            oid = str(p.get("owner_id", ""))
            if not pname or not oid:
                continue
            pkey = f"{oid}::{pname}"
            if pkey in self.auto_reply_page_vars:
                continue
            pvar = tk.BooleanVar(value=True)
            self.auto_reply_page_vars[pkey] = pvar
            owner_lbl = accounts_name_map.get(oid, oid)
            label_text = f"🖼️ {pname} ({owner_lbl})" if name_counts.get(pname, 0) > 1 else f"🖼️ {pname}"
            prow = ctk.CTkFrame(self.page_scroll_box, fg_color="transparent")
            prow.pack(fill="x", pady=1)
            ctk.CTkCheckBox(prow, text=label_text, variable=pvar, font=ctk.CTkFont(size=11)).pack(side="left", padx=2)

    def stop_auto_reply_campaign(self):
        AutoReplyEngine.stop()
        self.is_auto_reply_running = False
        self.is_loading_conversations = False
        try:
            if hasattr(self, "btn_run_auto_reply") and self.btn_run_auto_reply.winfo_exists():
                self.btn_run_auto_reply.configure(state="normal", text="🚀 SUBMIT & RUN AUTO REPLY BOT")
        except Exception:
            pass
        try:
            if hasattr(self, "btn_load_conversations") and self.btn_load_conversations.winfo_exists():
                self.btn_load_conversations.configure(state="normal", text="⟳ Load Conversations")
        except Exception:
            pass
        self.log_message("🛑 Auto Reply থামানোর নির্দেশ দেওয়া হয়েছে...", "warning")

    def reset_auto_reply_sent_history(self):
        if self.is_auto_reply_running or self.is_loading_conversations:
            messagebox.showwarning("চলমান", "চলমান প্রসেস শেষ হলে বা থামিয়ে তারপর Sent হিস্ট্রি রিসেট করুন।")
            return
        if messagebox.askyesno("Reset Sent History", "আগে পাঠানো সব কনভার্সেশনের রেকর্ড মুছে ফেলতে চান?"):
            AutoReplyEngine.clear_sent_history()
            self.log_message("🧹 আগে মেসেজ পাঠানো কনভার্সেশনের হিস্ট্রি রিসেট করা হয়েছে।", "info")
            for k, var in getattr(self, "auto_reply_chat_vars", {}).items():
                if k in getattr(self, "auto_reply_chat_items", {}):
                    self.auto_reply_chat_items[k]["already_sent"] = False
                    var.set(True)
                chk = getattr(self, "auto_reply_chat_widgets", {}).get(k)
                if chk and chk.winfo_exists():
                    old_txt = chk.cget("text").replace("  [Sent ✓]", "")
                    chk.configure(text=old_txt, text_color="#e6edf3")
            self._update_selected_conv_count()

    def reload_auto_reply_accounts(self, preserve_chats=False, *args):
        threading.Thread(
            target=lambda: self.populate_auto_reply_data_async(preserve_chats=preserve_chats),
            daemon=True,
        ).start()

    def populate_auto_reply_data_async(self, preserve_chats=False):
        folder = self.auto_reply_folder_var.get()
        accounts = profile_manager.load_accounts_by_folder(folder)
        accounts.sort(key=natural_sort_key)

        def _update_ui():
            if not hasattr(self, "id_scroll_box") or not self.id_scroll_box.winfo_exists():
                return
            for w in self.id_scroll_box.winfo_children():
                w.destroy()
            self.auto_reply_id_vars = {}
            accounts_name_map = {}
            for idx, acc in enumerate(accounts, start=1):
                aid = str(acc.get("id"))
                acc_disp = acc.get("name", f"Profile {idx:02d}")
                accounts_name_map[aid] = acc_disp
                var = tk.BooleanVar(value=True)
                self.auto_reply_id_vars[aid] = var
                row = ctk.CTkFrame(self.id_scroll_box, fg_color="transparent")
                row.pack(fill="x", pady=1)
                ctk.CTkCheckBox(row, text=acc_disp, variable=var, font=ctk.CTkFont(size=11)).pack(side="left", padx=4)
                cur_acc = dict(acc)
                ctk.CTkButton(
                    row,
                    text="Del",
                    width=35,
                    height=20,
                    fg_color="#da3633",
                    font=ctk.CTkFont(size=9),
                    command=lambda target_id=aid: self.delete_single_profile(target_id),
                ).pack(side="right", padx=2)
                ctk.CTkButton(
                    row,
                    text="Open",
                    width=40,
                    height=20,
                    fg_color="#238636",
                    font=ctk.CTkFont(size=9),
                    command=lambda a=cur_acc: self.launch_specific_profile(a),
                ).pack(side="right", padx=2)

            acc_ids = set(self.auto_reply_id_vars.keys())
            saved_pages = [p for p in profile_manager.load_pages() if str(p.get("owner_id")) in acc_ids]
            self._render_auto_reply_pages_list(saved_pages, accounts_name_map)

            if not preserve_chats:
                self.auto_reply_chat_vars = {}
                self.auto_reply_chat_items = {}
                self._chat_avatar_images = []
                if hasattr(self, "chat_scroll_box") and self.chat_scroll_box.winfo_exists():
                    for w in self.chat_scroll_box.winfo_children():
                        w.destroy()
                    ctk.CTkLabel(
                        self.chat_scroll_box,
                        text="রিয়েল চ্যাট ও প্রোফাইল পিক লোড করতে 'Load Conversations' চাপুন...",
                        text_color="#8b949e",
                        font=ctk.CTkFont(size=10),
                    ).pack(pady=10)
                if hasattr(self, "lbl_total_conv") and self.lbl_total_conv.winfo_exists():
                    self.lbl_total_conv.configure(text="0")
                if hasattr(self, "lbl_selected_conv") and self.lbl_selected_conv.winfo_exists():
                    self.lbl_selected_conv.configure(text="0")

        try:
            self.after(0, _update_ui)
        except Exception:
            pass

    def fetch_pages_for_selected_accounts(self):
        selected_ids = [aid for aid, var in getattr(self, "auto_reply_id_vars", {}).items() if var.get()]
        if not selected_ids:
            messagebox.showwarning("Warning", "অন্তত একটি আইডি সিলেক্ট করুন!")
            return

        def worker():
            accounts = profile_manager.load_accounts()
            accounts_name_map = {str(a.get("id")): a.get("name", str(a.get("id"))) for a in accounts}
            target_accs = [acc for acc in accounts if str(acc.get("id")) in selected_ids]
            max_w = self._get_max_workers(3)
            with ThreadPoolExecutor(max_workers=max_w) as executor:
                futures = [
                    executor.submit(
                        fetch_real_pages_from_profile, str(acc.get("id")), acc.get("cookies", ""), acc.get("proxy"), self.log_message
                    )
                    for acc in target_accs
                    if not self._is_profile_active(acc.get("id"))
                ]
                for f in as_completed(futures):
                    try:
                        f.result()
                    except Exception:
                        pass

            def update_ui():
                saved_pages = [p for p in profile_manager.load_pages() if str(p.get("owner_id")) in selected_ids]
                self._render_auto_reply_pages_list(saved_pages, accounts_name_map)

            try:
                self.after(0, update_ui)
            except Exception:
                pass
            gc.collect()

        threading.Thread(target=worker, daemon=True).start()

    def toggle_all_ids_auto_reply(self):
        state = self.id_master_chk_var.get()
        for var in getattr(self, "auto_reply_id_vars", {}).values():
            var.set(state)

    def toggle_all_pages_auto_reply(self):
        state = self.page_master_chk_var.get()
        for var in getattr(self, "auto_reply_page_vars", {}).values():
            var.set(state)

    def toggle_select_all_chats_auto_reply(self):
        chat_vars = getattr(self, "auto_reply_chat_vars", {})
        if not chat_vars:
            return
        all_selected = all(v.get() for v in chat_vars.values())
        new_state = not all_selected
        for v in chat_vars.values():
            v.set(new_state)
        self._update_selected_conv_count()

    def _update_selected_conv_count(self):
        cnt = sum(1 for v in getattr(self, "auto_reply_chat_vars", {}).values() if v.get())
        if hasattr(self, "lbl_selected_conv") and self.lbl_selected_conv.winfo_exists():
            self.lbl_selected_conv.configure(text=str(cnt))

    def load_conversations_for_selected(self):
        if self.is_loading_conversations or self.is_auto_reply_running:
            messagebox.showinfo("চলমান", "আগের প্রসেস চলছে, একটু অপেক্ষা করুন।")
            return
        selected_ids = [aid for aid, var in getattr(self, "auto_reply_id_vars", {}).items() if var.get()]
        selected_pages = [pkey for pkey, var in getattr(self, "auto_reply_page_vars", {}).items() if var.get()]
        if not selected_ids and not selected_pages:
            messagebox.showwarning("Warning", "অন্তত একটি আইডি বা পেজ সিলেক্ট করুন!")
            return

        limit_val = self.per_account_limit_entry.get().strip() or "10"
        try:
            threads_val = max(1, int(self.auto_reply_threads_entry.get().strip()))
        except Exception:
            threads_val = 2
        self.lbl_limit_conv.configure(text=limit_val)
        self.is_loading_conversations = True
        try:
            if hasattr(self, "btn_load_conversations") and self.btn_load_conversations.winfo_exists():
                self.btn_load_conversations.configure(state="disabled", text="⏳ Loading Conversations...")
        except Exception:
            pass

        for w in self.chat_scroll_box.winfo_children():
            w.destroy()
        ctk.CTkLabel(
            self.chat_scroll_box,
            text="⏳ ব্যাকগ্রাউন্ডে সব রিয়েল ইনবক্স কনভার্সেশন লোড হচ্ছে...",
            text_color="#d29922",
        ).pack(pady=10)
        self.log_message(
            f"🔍 [Load Conversations] সব কনভার্সেশন লোড শুরু হয়েছে (থ্রেড: {threads_val}, এখন কোনো মেসেজ যাবে না)...",
            "info",
        )

        def worker():
            loop = get_thread_event_loop()
            try:
                chats = loop.run_until_complete(
                    AutoReplyEngine.fetch_conversations_async(
                        selected_ids=selected_ids,
                        selected_pages=selected_pages,
                        limit=None,
                        max_threads=threads_val,
                        bg_mode=True,
                        log_callback=self.log_message,
                    )
                )

                downloaded_pil = {}
                if Image is not None:
                    for c in chats:
                        av_url = c.get("avatar_url", "")
                        if av_url and av_url.startswith("http"):
                            try:
                                r = requests.get(av_url, timeout=2.5, headers={"User-Agent": "Mozilla/5.0"})
                                if r.status_code == 200:
                                    pil_img = Image.open(io.BytesIO(r.content)).convert("RGB").resize((22, 22))
                                    downloaded_pil[c["uid_key"]] = pil_img
                            except Exception:
                                pass

                def _render():
                    if not hasattr(self, "chat_scroll_box") or not self.chat_scroll_box.winfo_exists():
                        return
                    for w in self.chat_scroll_box.winfo_children():
                        w.destroy()
                    self.auto_reply_chat_vars = {}
                    self.auto_reply_chat_items = {}
                    self.auto_reply_chat_widgets = {}
                    self._chat_avatar_images = []

                    if not chats:
                        ctk.CTkLabel(
                            self.chat_scroll_box,
                            text="কোনো কনভার্সেশন পাওয়া যায়নি। লগইন ও ইনবক্স যাচাই করুন।",
                            text_color="#8b949e",
                            font=ctk.CTkFont(size=10),
                        ).pack(pady=10)
                        self.lbl_total_conv.configure(text="0")
                        self.lbl_selected_conv.configure(text="0")
                        return

                    for c in chats:
                        key = c["uid_key"]
                        is_sent = bool(c.get("already_sent", False))
                        var = tk.BooleanVar(value=not is_sent)
                        self.auto_reply_chat_vars[key] = var
                        self.auto_reply_chat_items[key] = c

                        src_tag = (
                            f"[Page: {c['page_name']}]"
                            if c["source_type"] == "page"
                            else f"[ID: {c['account_name']}]"
                        )
                        sent_badge = "  [Sent ✓]" if is_sent else ""
                        row = ctk.CTkFrame(self.chat_scroll_box, fg_color="#161b22", corner_radius=5)
                        row.pack(fill="x", pady=2, padx=2)

                        pil_img = downloaded_pil.get(key)
                        if pil_img is not None:
                            ctk_img = ctk.CTkImage(light_image=pil_img, dark_image=pil_img, size=(22, 22))
                            self._chat_avatar_images.append(ctk_img)
                            ctk.CTkLabel(row, text="", image=ctk_img, width=26).pack(side="left", padx=(4, 2), pady=2)
                        else:
                            ctk.CTkLabel(
                                row, text="👤" if c["source_type"] == "profile" else "🖼️", font=ctk.CTkFont(size=12)
                            ).pack(side="left", padx=(6, 2), pady=2)

                        chk = ctk.CTkCheckBox(
                            row,
                            text=f"{c['chat_name']}  •  {src_tag}{sent_badge}",
                            variable=var,
                            text_color="#8b949e" if is_sent else "#e6edf3",
                            font=ctk.CTkFont(size=11),
                            command=self._update_selected_conv_count,
                        )
                        chk.pack(side="left", padx=4, pady=2)
                        self.auto_reply_chat_widgets[key] = chk

                    self.lbl_total_conv.configure(text=str(len(chats)))
                    self._update_selected_conv_count()
                    self.log_message(
                        f"✅ মোট {len(chats)}টি কনভার্সেশন লোড হয়েছে! এবার মেসেজ লিখে 'SUBMIT & RUN AUTO REPLY BOT' চাপুন।",
                        "success",
                    )

                try:
                    self.after(0, _render)
                except Exception:
                    pass
            except Exception as e:
                self.log_message(f"❌ [Load Conversations Error]: {e}", "error")
            finally:
                self.is_loading_conversations = False

                def _restore_load_btn():
                    try:
                        if hasattr(self, "btn_load_conversations") and self.btn_load_conversations.winfo_exists():
                            self.btn_load_conversations.configure(state="normal", text="⟳ Load Conversations")
                    except Exception:
                        pass

                try:
                    self.after(0, _restore_load_btn)
                except Exception:
                    pass
                safely_close_loop(loop)
                gc.collect()

        threading.Thread(target=worker, daemon=True).start()

    def trigger_auto_reply_broadcast(self):
        if self.is_auto_reply_running or self.is_loading_conversations:
            messagebox.showinfo("চলমান", "Auto Reply ইতিমধ্যে চলছে! থামাতে চাইলে '🛑 Stop' চাপুন।")
            return
        msg = self.broadcast_textbox.get("1.0", "end").strip()
        if not msg:
            messagebox.showwarning("Warning", "অনুগ্রহ করে অটো-রিপ্লাই মেসেজ লিখুন!")
            return
        selected_ids = [aid for aid, var in getattr(self, "auto_reply_id_vars", {}).items() if var.get()]
        selected_pages = [pkey for pkey, var in getattr(self, "auto_reply_page_vars", {}).items() if var.get()]
        selected_id_set = set(map(str, selected_ids))
        selected_page_set = set(selected_pages)
        selected_chats = []
        for k, var in getattr(self, "auto_reply_chat_vars", {}).items():
            if not var.get() or k not in getattr(self, "auto_reply_chat_items", {}):
                continue
            item = self.auto_reply_chat_items[k]
            if item.get("source_type") == "page":
                item_pkey = f"{item.get('account_id')}::{item.get('page_name')}"
                if item_pkey in selected_page_set or item.get("page_name") in selected_page_set:
                    selected_chats.append(item)
            elif str(item.get("account_id")) in selected_id_set:
                selected_chats.append(item)

        if getattr(self, "auto_reply_chat_items", None) and not selected_chats:
            messagebox.showwarning("Warning", "সিলেক্টেড আইডি/পেজের জন্য অন্তত একটি কনভার্সেশন সিলেক্ট করুন!")
            return
        if not selected_chats and not selected_ids and not selected_pages:
            messagebox.showwarning("Warning", "কমপক্ষে একটি আইডি, পেজ বা কনভার্সেশন সিলেক্ট করুন!")
            return

        bg_mode = bool(self.bg_mode_var.get())
        limit_val = self.per_account_limit_entry.get().strip() or "10"
        try:
            threads_val = max(1, int(self.auto_reply_threads_entry.get().strip()))
        except Exception:
            threads_val = 2
        self.lbl_limit_conv.configure(text=limit_val)
        self.is_auto_reply_running = True
        self.btn_run_auto_reply.configure(state="disabled", text="⏳ Running...")

        def run_engine():
            loop = get_thread_event_loop()
            try:
                loop.run_until_complete(
                    AutoReplyEngine.process_broadcast_logic_async(
                        selected_ids,
                        selected_pages,
                        selected_chats,
                        msg,
                        limit=limit_val,
                        max_threads=threads_val,
                        bg_mode=bg_mode,
                        log_callback=self.log_message,
                    )
                )
                if not AutoReplyEngine.stop_flag:
                    try:
                        self.after(0, lambda: messagebox.showinfo("Success", "ব্রডকাস্ট ও অটো-রিপ্লাই সম্পন্ন হয়েছে!"))
                    except Exception:
                        pass
            except Exception as e:
                self.log_message(f"❌ [Broadcast Error]: {e}", "error")
            finally:
                self.is_auto_reply_running = False

                def _reset():
                    if hasattr(self, "btn_run_auto_reply") and self.btn_run_auto_reply.winfo_exists():
                        self.btn_run_auto_reply.configure(state="normal", text="🚀 SUBMIT & RUN AUTO REPLY BOT")

                try:
                    self.after(0, _reset)
                except Exception:
                    pass
                safely_close_loop(loop)
                gc.collect()

        threading.Thread(target=run_engine, daemon=True).start()

    # ==================== PROFILE MANAGER VIEW ====================
    def show_profile_manager_view(self):
        self.current_page = "Profile Manager"
        self.highlight_menu("Profile Manager")
        self.checkbox_vars.clear()
        self.status_labels.clear()

        for widget in self.view_container.winfo_children():
            widget.destroy()

        left_pane = ctk.CTkFrame(self.view_container, fg_color="transparent")
        left_pane.pack(fill="both", expand=True)

        header = ctk.CTkFrame(left_pane, fg_color="transparent")
        header.pack(fill="x", pady=(0, 8))
        ctk.CTkLabel(header, text="👤 Profile Manager", font=ctk.CTkFont(size=18, weight="bold")).pack(side="left")

        available_folders = ["All"] + profile_manager.get_all_folders()
        folder_box = ctk.CTkFrame(header, fg_color="#11151c", corner_radius=6)
        folder_box.pack(side="left", padx=10)
        ctk.CTkLabel(folder_box, text="📁", font=ctk.CTkFont(size=11, weight="bold")).pack(side="left", padx=(8, 2), pady=4)
        ctk.CTkComboBox(
            folder_box,
            values=available_folders,
            width=120,
            height=28,
            variable=self.selected_folder_var,
            command=lambda sf: [
                self.selected_account_ids.clear(),
                self.selected_folder_var.set(sf),
                self.show_profile_manager_view(),
            ],
        ).pack(side="left", padx=4, pady=4)

        threads_box = ctk.CTkFrame(header, fg_color="#11151c", corner_radius=6)
        threads_box.pack(side="left", padx=5)
        ctk.CTkLabel(threads_box, text="🌐 Max:", font=ctk.CTkFont(size=11, weight="bold")).pack(side="left", padx=(8, 4), pady=4)
        ctk.CTkComboBox(
            threads_box, values=["1", "2", "3", "5", "8", "10"], width=60, height=28, variable=self.browser_limit_var
        ).pack(side="left", padx=4, pady=4)

        bots_list = ["Reels Commenter", "Meta Video & Story", "Page Creator", "Bulk Login", "Account Checker", "Auto Reply"]
        bot_box = ctk.CTkFrame(header, fg_color="#11151c", corner_radius=6)
        bot_box.pack(side="left", padx=6)
        ctk.CTkLabel(bot_box, text="🤖", font=ctk.CTkFont(size=11, weight="bold")).pack(side="left", padx=(8, 2), pady=4)
        ctk.CTkComboBox(bot_box, values=bots_list, width=155, height=28, variable=self.selected_bot_var).pack(
            side="left", padx=3, pady=4
        )
        ctk.CTkButton(bot_box, text="▶", width=36, height=26, fg_color="#1f6feb", command=self.run_selected_quick_bot).pack(
            side="left", padx=(2, 6), pady=4
        )

        action_bar = ctk.CTkFrame(header, fg_color="transparent")
        action_bar.pack(side="right")
        ctk.CTkButton(
            action_bar,
            text="🚀 Multi-Login",
            width=90,
            height=28,
            fg_color="#2ea043",
            font=ctk.CTkFont(size=11, weight="bold"),
            command=self.trigger_multi_browser_login,
        ).pack(side="left", padx=2)
        ctk.CTkButton(action_bar, text="☑ All", width=55, height=28, fg_color="#30363d", command=self.toggle_select_all).pack(
            side="left", padx=2
        )
        ctk.CTkButton(
            action_bar, text="📁 Move", width=55, height=28, fg_color="#316dca", command=self.trigger_move_selected
        ).pack(side="left", padx=2)
        ctk.CTkButton(
            action_bar, text="🗑️ Del", width=50, height=28, fg_color="#da3633", command=self.trigger_delete_selected
        ).pack(side="left", padx=2)
        ctk.CTkButton(
            action_bar, text="+ Folder", width=65, height=28, fg_color="#8957e5", command=self.create_custom_folder
        ).pack(side="left", padx=2)
        ctk.CTkButton(
            action_bar, text="⚡ Check", width=65, height=28, fg_color="#1f6feb", command=self.trigger_check_all
        ).pack(side="left", padx=2)

        table_frame = ctk.CTkScrollableFrame(
            left_pane, fg_color="#11151c", corner_radius=8, border_width=1, border_color="#21262d"
        )
        table_frame.pack(fill="both", expand=True)

        headers = [
            ("Select", 50),
            ("Profile", 130),
            ("FB ID / UID", 150),
            ("Folder", 100),
            ("Status", 110),
            ("Cookies", 75),
            ("Direct Actions", 220),
        ]
        head_row = ctk.CTkFrame(table_frame, fg_color="#0a0d12", height=35)
        head_row.pack(fill="x", padx=5, pady=5)
        for h_text, w in headers:
            ctk.CTkLabel(head_row, text=h_text, width=w, font=ctk.CTkFont(size=12, weight="bold"), anchor="w").pack(
                side="left", padx=5, pady=5
            )

        cur_folder = self.selected_folder_var.get()
        accounts = profile_manager.load_accounts_by_folder(cur_folder)
        if not accounts:
            ctk.CTkLabel(table_frame, text=f"'{cur_folder}' ফোল্ডারে কোনো আইডি পাওয়া যায়নি।", text_color="#8b949e").pack(pady=30)
            return

        accounts.sort(key=natural_sort_key)
        for index, acc in enumerate(accounts, start=1):
            aid = str(acc.get("id"))
            display_name = acc.get("name") or f"Profile {index:02d}"
            fb_uid = acc.get("fb_uid") or acc.get("email") or "N/A"
            folder_tag = acc.get("folder", "Main")
            raw_status = acc.get("status", "Unchecked")
            has_cookies = "🟢 Yes" if acc.get("cookies") else "⚪ No"

            status_map = {
                "Live": ("🟢 Live", "#3fb950"),
                "Checkpoint": ("🟡 Checkpoint", "#d29922"),
                "Dead": ("🔴 Dead", "#da3633"),
                "LoginRequired": ("🔴 LoginRequired", "#da3633"),
                "WrongPassword": ("🔴 WrongPassword", "#da3633"),
                "Error": ("🟠 Error", "#d29922"),
            }
            status_text, status_color = status_map.get(raw_status, ("⚪ Unchecked", "#8b949e"))

            row = ctk.CTkFrame(table_frame, fg_color="#161b22", height=40)
            row.pack(fill="x", padx=5, pady=2)

            chk_var = tk.BooleanVar(value=aid in self.selected_account_ids)
            self.checkbox_vars[aid] = chk_var
            ctk.CTkCheckBox(
                row,
                text="",
                width=25,
                variable=chk_var,
                command=lambda a=aid, v=chk_var: self.selected_account_ids.add(a)
                if v.get()
                else self.selected_account_ids.discard(a),
            ).pack(side="left", padx=(10, 5))

            ctk.CTkLabel(row, text=display_name, width=130, anchor="w", font=ctk.CTkFont(weight="bold")).pack(side="left", padx=5)
            ctk.CTkLabel(row, text=fb_uid, width=150, anchor="w", text_color="#58a6ff" if fb_uid != "N/A" else "#8b949e").pack(
                side="left", padx=5
            )
            ctk.CTkLabel(row, text=f"📁 {folder_tag}", width=100, anchor="w", text_color="#58a6ff").pack(side="left", padx=5)

            lbl_status = ctk.CTkLabel(row, text=status_text, width=110, anchor="w", text_color=status_color, font=ctk.CTkFont(weight="bold"))
            lbl_status.pack(side="left", padx=5)
            self.status_labels[aid] = lbl_status
            ctk.CTkLabel(row, text=has_cookies, width=75, anchor="w").pack(side="left", padx=5)

            action_box = ctk.CTkFrame(row, fg_color="transparent", width=220)
            action_box.pack(side="left", padx=5)
            cur_acc_data = dict(acc)
            ctk.CTkButton(
                action_box,
                text="Check",
                width=50,
                height=26,
                fg_color="#30363d",
                font=ctk.CTkFont(size=11),
                command=lambda a=cur_acc_data: self.check_single_profile(a),
            ).pack(side="left", padx=2)
            ctk.CTkButton(
                action_box,
                text="Open",
                width=55,
                height=26,
                fg_color="#238636",
                font=ctk.CTkFont(size=11),
                command=lambda a=cur_acc_data: self.launch_specific_profile(a),
            ).pack(side="left", padx=2)
            ctk.CTkButton(
                action_box,
                text="Delete",
                width=50,
                height=26,
                fg_color="#da3633",
                font=ctk.CTkFont(size=11),
                command=lambda target_id=aid: self.delete_single_profile(target_id),
            ).pack(side="left", padx=2)

    # ==================== DASHBOARD & PAGE MANAGER ====================
    def show_dashboard_view(self):
        self.current_page = "Dashboard"
        self.highlight_menu("Dashboard")
        for widget in self.view_container.winfo_children():
            widget.destroy()

        scroll = ctk.CTkScrollableFrame(self.view_container, fg_color="transparent")
        scroll.pack(fill="both", expand=True)

        accounts = profile_manager.load_accounts()
        pages = profile_manager.load_pages()

        header = ctk.CTkFrame(scroll, fg_color="transparent")
        header.pack(fill="x", pady=(0, 10))
        ctk.CTkLabel(header, text="১৯-২০ Team Dashboard", font=ctk.CTkFont(size=22, weight="bold")).pack(anchor="w")
        ctk.CTkLabel(
            header, text="Enterprise Facebook Multi-Session Automation Hub", text_color="#8b949e", font=ctk.CTkFont(size=12)
        ).pack(anchor="w")

        stat_cards = ctk.CTkFrame(scroll, fg_color="transparent")
        stat_cards.pack(fill="x", pady=(0, 15))
        stat_cards.grid_columnconfigure((0, 1, 2, 3), weight=1)

        self.create_stat_card(stat_cards, 0, "ACTIVE PROFILES", str(len(accounts)))
        self.create_stat_card(stat_cards, 1, "CONNECTED PAGES", str(len(pages)))
        self.create_stat_card(stat_cards, 2, "AUTOMATION SUITE", "6 Active Bots")
        self.create_stat_card(stat_cards, 3, "LICENSE STATUS", self.license_info.get("expiry", "Active"))

        ctk.CTkButton(
            scroll,
            text="🚀 Go to Automation Bots Studio",
            fg_color="#1f6feb",
            height=40,
            font=ctk.CTkFont(size=13, weight="bold"),
            command=self.show_automation_bots_view,
        ).pack(fill="x", pady=10)

    def show_page_manager_view(self):
        self.current_page = "Page Manager"
        self.highlight_menu("Page Manager")
        for widget in self.view_container.winfo_children():
            widget.destroy()

        header = ctk.CTkFrame(self.view_container, fg_color="transparent")
        header.pack(fill="x", pady=(0, 10))
        ctk.CTkLabel(header, text="📄 Facebook Page Manager (Auto-Fetched)", font=ctk.CTkFont(size=18, weight="bold")).pack(
            side="left"
        )

        btn_box = ctk.CTkFrame(header, fg_color="transparent")
        btn_box.pack(side="right")
        ctk.CTkButton(btn_box, text="➕ Create Pages", fg_color="#8957e5", height=32, command=self.open_page_creator_studio).pack(
            side="left", padx=4
        )
        ctk.CTkButton(
            btn_box, text="🔄 Fetch All Pages Now", fg_color="#2ea043", hover_color="#238636", height=32, command=self.fetch_all_pages_background
        ).pack(side="left", padx=4)

        table_frame = ctk.CTkScrollableFrame(
            self.view_container, fg_color="#11151c", corner_radius=8, border_width=1, border_color="#21262d"
        )
        table_frame.pack(fill="both", expand=True)

        headers = [("Page Name", 220), ("Page ID / Asset ID", 180), ("Owner Profile", 140), ("Status", 100), ("Direct Actions", 180)]
        head_row = ctk.CTkFrame(table_frame, fg_color="#0a0d12", height=35)
        head_row.pack(fill="x", padx=5, pady=5)
        for h_text, w in headers:
            ctk.CTkLabel(head_row, text=h_text, width=w, font=ctk.CTkFont(size=12, weight="bold"), anchor="w").pack(
                side="left", padx=6, pady=5
            )

        pages = profile_manager.load_pages()
        accounts_dict = {str(a.get("id")): a.get("name") for a in profile_manager.load_accounts()}

        if not pages:
            ctk.CTkLabel(
                table_frame, text="কোনো পেজ পাওয়া যায়নি। উপরে 'Fetch All Pages Now' বাটনে ক্লিক করুন।", text_color="#8b949e"
            ).pack(pady=30)
            return

        for p in pages:
            p_id = p.get("id")
            p_name = p.get("page_name", "Unknown")
            p_url = p.get("page_url", "")
            fb_page_id = p.get("page_id", "N/A")
            owner_id = str(p.get("owner_id", ""))
            owner_name = accounts_dict.get(owner_id, owner_id or "N/A")
            status = p.get("status", "Active")

            row = ctk.CTkFrame(table_frame, fg_color="#161b22", height=40)
            row.pack(fill="x", padx=5, pady=2)
            ctk.CTkLabel(row, text=p_name, width=220, anchor="w", font=ctk.CTkFont(weight="bold")).pack(side="left", padx=6)
            ctk.CTkLabel(row, text=str(fb_page_id), width=180, anchor="w", text_color="#8b949e").pack(side="left", padx=6)
            ctk.CTkLabel(row, text=str(owner_name), width=140, anchor="w", text_color="#1f6feb").pack(side="left", padx=6)
            ctk.CTkLabel(row, text="🟢 " + status, width=100, anchor="w", text_color="#3fb950").pack(side="left", padx=6)

            action_box = ctk.CTkFrame(row, fg_color="transparent", width=180)
            action_box.pack(side="left", padx=6)
            ctk.CTkButton(
                action_box,
                text="Open",
                width=65,
                height=26,
                fg_color="#238636",
                font=ctk.CTkFont(size=11),
                command=lambda u=p_url, oid=owner_id: self.launch_specific_page(u, oid),
            ).pack(side="left", padx=2)
            ctk.CTkButton(
                action_box,
                text="✕",
                width=35,
                height=26,
                fg_color="#da3633",
                font=ctk.CTkFont(size=11),
                command=lambda pid=p_id: self.delete_page_record(pid),
            ).pack(side="left", padx=2)

    def launch_specific_page(self, page_url, owner_id=""):
        if owner_id and not self._try_acquire_profile(owner_id):
            messagebox.showinfo("চলমান", "এই ওনার প্রোফাইলটি ইতিমধ্যে ওপেন আছে!")
            return
        accounts = {str(a.get("id")): a for a in profile_manager.load_accounts()}
        owner_acc = accounts.get(str(owner_id), {})
        target = page_url if page_url and page_url.startswith("http") else "https://www.facebook.com/pages/?category=your_pages"

        def run_open():
            loop = get_thread_event_loop()
            try:
                loop.run_until_complete(
                    self.login_bot.open_profile_session(
                        account_id=owner_id or "page_session",
                        fb_uid=owner_acc.get("fb_uid") or owner_acc.get("email") or "",
                        password=owner_acc.get("password", ""),
                        cookies_str=owner_acc.get("cookies", ""),
                        proxy=owner_acc.get("proxy"),
                        two_factor_secret=owner_acc.get("two_factor_secret", ""),
                        headless=False,
                        keep_open=True,
                        target_url=target,
                        log_callback=self.log_message,
                    )
                )
            except Exception as e:
                self.log_message(f"❌ [Page Open Error]: {e}", "error")
            finally:
                if owner_id:
                    self._release_profile(owner_id)
                safely_close_loop(loop)

        threading.Thread(target=run_open, daemon=True).start()

    def fetch_all_pages_background(self):
        def worker():
            self.log_message("🔄 সব লাইভ অ্যাকাউন্ট থেকে পেজ ফেচিং শুরু হয়েছে...", "warning")
            accounts = profile_manager.load_accounts()
            live_accs = [a for a in accounts if a.get("status") == "Live" or a.get("cookies")] or accounts
            max_w = self._get_max_workers(3)
            with ThreadPoolExecutor(max_workers=max_w) as executor:
                futures = [
                    executor.submit(
                        fetch_real_pages_from_profile, str(acc.get("id")), acc.get("cookies", ""), acc.get("proxy"), self.log_message
                    )
                    for acc in live_accs
                    if not self._is_profile_active(acc.get("id"))
                ]
                for f in as_completed(futures):
                    try:
                        f.result()
                    except Exception:
                        pass
            self.after(0, lambda: self.show_page_manager_view() if self.current_page == "Page Manager" else None)
            self.log_message("✅ পেজ ফেচিং সফলভাবে শেষ হয়েছে!", "success")
            self.after(0, lambda: messagebox.showinfo("Success", "সকল অ্যাকাউন্ট স্ক্যান করে পেজগুলো যুক্ত করা হয়েছে!"))
            gc.collect()

        threading.Thread(target=worker, daemon=True).start()

    def delete_page_record(self, pid):
        if messagebox.askyesno("Confirm", "পেজটি ডিলিট করতে চান?"):
            profile_manager.delete_page_by_id(pid)
            self.refresh_active_view()

    # ==================== ACCOUNT ACTIONS ====================
    def trigger_multi_browser_login(self):
        self.stop_all_flag = False
        cur_folder = self.selected_folder_var.get()
        all_accs = profile_manager.load_accounts()
        if self.selected_account_ids:
            target_accounts = [
                a for a in all_accs
                if str(a.get("id")) in self.selected_account_ids
                and (not cur_folder or cur_folder == "All" or str(a.get("folder", "Main")) == str(cur_folder))
            ]
        elif cur_folder and cur_folder != "All":
            target_accounts = profile_manager.load_accounts_by_folder(cur_folder)
        else:
            target_accounts = all_accs

        if not target_accounts:
            messagebox.showwarning("Warning", "লগইন করার জন্য কোনো আইডি পাওয়া যায়নি!")
            return

        max_workers = self._get_max_workers(3)

        def run_worker_task(acc):
            if self.stop_all_flag:
                return
            aid = str(acc.get("id"))
            name = acc.get("name", "Unknown")
            if not self._try_acquire_profile(aid):
                return
            self.safe_update_status(aid, "⏳ Logging in...", "#d29922")

            loop = get_thread_event_loop()
            try:
                status = loop.run_until_complete(
                    self.login_bot.open_profile_session(
                        account_id=aid,
                        fb_uid=acc.get("fb_uid") or acc.get("email") or "",
                        password=acc.get("password", ""),
                        cookies_str=acc.get("cookies", ""),
                        proxy=acc.get("proxy"),
                        two_factor_secret=acc.get("two_factor_secret", ""),
                        headless=False,
                        keep_open=False,
                        log_callback=self.log_message,
                    )
                )
                if status == "Live":
                    self.safe_update_status(aid, "🟢 Live", "#3fb950")
                    latest_accs = {str(a.get("id")): a for a in profile_manager.load_accounts()}
                    fresh_cookies = latest_accs.get(aid, {}).get("cookies", "") or acc.get("cookies", "")
                    fetch_real_pages_from_profile(aid, fresh_cookies, acc.get("proxy"), self.log_message)
                else:
                    self.safe_update_status(aid, f"🔴 {status}", "#da3633")
            except Exception as e:
                self.log_message(f"❌ Login Worker ({name}): {e}", "error")
                self.safe_update_status(aid, "🔴 Error", "#da3633")
            finally:
                safely_close_loop(loop)
                self._release_profile(aid)

        def executor_manager():
            with ThreadPoolExecutor(max_workers=max_workers) as executor:
                futures = [executor.submit(run_worker_task, acc) for acc in target_accounts if not self.stop_all_flag]
                for future in as_completed(futures):
                    try:
                        future.result()
                    except Exception:
                        pass
            self.log_message("✅ মাল্টি-লগইন প্রসেস সম্পন্ন হয়েছে!", "success")
            self.after(0, self.refresh_active_view)
            gc.collect()

        threading.Thread(target=executor_manager, daemon=True).start()

    def toggle_select_all(self):
        accounts = profile_manager.load_accounts_by_folder(self.selected_folder_var.get())
        if not accounts:
            return
        current_ids = {str(acc.get("id")) for acc in accounts}
        all_selected = current_ids.issubset(self.selected_account_ids)
        for aid in current_ids:
            if all_selected:
                self.selected_account_ids.discard(aid)
                if aid in self.checkbox_vars:
                    self.checkbox_vars[aid].set(False)
            else:
                self.selected_account_ids.add(aid)
                if aid in self.checkbox_vars:
                    self.checkbox_vars[aid].set(True)

    def create_custom_folder(self):
        new_name = simpledialog.askstring("New Folder", "নতুন ফোল্ডারের নাম দিন:")
        if new_name and new_name.strip():
            folder_clean = new_name.strip()
            profile_manager.add_custom_folder(folder_clean)
            self.selected_folder_var.set(folder_clean)
            self.show_profile_manager_view()

    def trigger_move_selected(self):
        if not self.selected_account_ids:
            messagebox.showwarning("Warning", "প্রথমে অন্তত একটি আইডি সিলেক্ট করুন!")
            return
        all_folders = profile_manager.get_all_folders()
        mv_win = ctk.CTkToplevel(self)
        mv_win.title("Move Accounts")
        mv_win.geometry("340x220")
        mv_win.attributes("-topmost", True)

        ctk.CTkLabel(
            mv_win, text=f"সিলেক্ট করা {len(self.selected_account_ids)}টি আইডি মুভ করুন:", font=ctk.CTkFont(size=12, weight="bold")
        ).pack(pady=15)
        target_var = tk.StringVar(value=all_folders[0])
        ctk.CTkComboBox(mv_win, values=all_folders, variable=target_var, width=220).pack(pady=5)

        def do_move():
            target_f = target_var.get()
            profile_manager.move_accounts_to_folder(list(self.selected_account_ids), target_f)
            self.selected_account_ids.clear()
            mv_win.destroy()
            self.selected_folder_var.set(target_f)
            self.show_profile_manager_view()

        ctk.CTkButton(mv_win, text="Confirm Move", fg_color="#238636", command=do_move, width=220).pack(pady=15)

    def trigger_delete_selected(self):
        if not self.selected_account_ids:
            messagebox.showwarning("Warning", "মুছে ফেলার জন্য অন্তত একটি আইডি সিলেক্ট করুন!")
            return
        busy_ids = self.selected_account_ids.intersection(self._active_profiles_snapshot())
        if busy_ids:
            messagebox.showwarning("Warning", "সিলেক্ট করা কিছু প্রোফাইল এখনো চালু আছে! আগে Stop বা ব্রাউজার বন্ধ করুন।")
            return
        if messagebox.askyesno("Confirm Delete", f"সিলেক্ট করা {len(self.selected_account_ids)}টি আইডি মুছে ফেলতে চান?"):
            profile_manager.delete_accounts_bulk(list(self.selected_account_ids))
            self.selected_account_ids.clear()
            self.show_profile_manager_view()

    def delete_single_profile(self, aid):
        if self._is_profile_active(aid):
            messagebox.showwarning("Warning", "এই প্রোফাইলটি এখন চালু আছে! আগে ব্রাউজার বন্ধ করুন।")
            return
        if messagebox.askyesno("Confirm", "প্রোফাইলটি ডিলিট করতে চান?"):
            profile_manager.delete_accounts_bulk([aid])
            self.selected_account_ids.discard(aid)
            if self.current_page == "Auto Reply":
                for k in [
                    key for key, item in list(getattr(self, "auto_reply_chat_items", {}).items())
                    if str(item.get("account_id")) == str(aid)
                ]:
                    self.auto_reply_chat_items.pop(k, None)
                    self.auto_reply_chat_vars.pop(k, None)
                self.reload_auto_reply_accounts(preserve_chats=True)
            else:
                self.refresh_active_view()

    def launch_specific_profile(self, account_dict):
        aid = str(account_dict.get("id"))
        if not self._try_acquire_profile(aid):
            messagebox.showinfo("চলমান", "এই প্রোফাইলের ব্রাউজার ইতিমধ্যে খোলা রয়েছে!")
            return

        def run():
            self.safe_update_status(aid, "⏳ Opening...", "#d29922")
            loop = get_thread_event_loop()
            try:
                fresh_map = {str(a.get("id")): a for a in profile_manager.load_accounts()}
                latest_acc = fresh_map.get(aid, account_dict)
                status = loop.run_until_complete(
                    self.login_bot.open_profile_session(
                        account_id=aid,
                        fb_uid=latest_acc.get("fb_uid") or latest_acc.get("email") or "",
                        password=latest_acc.get("password", ""),
                        cookies_str=latest_acc.get("cookies", ""),
                        proxy=latest_acc.get("proxy"),
                        two_factor_secret=latest_acc.get("two_factor_secret", ""),
                        headless=False,
                        keep_open=True,
                        log_callback=self.log_message,
                    )
                )
                if status == "Live":
                    self.safe_update_status(aid, "🟢 Live", "#3fb950")
                else:
                    self.after(0, self.refresh_active_view)
            finally:
                self._release_profile(aid)
                safely_close_loop(loop)

        threading.Thread(target=run, daemon=True).start()

    def check_single_profile(self, account_dict):
        aid = str(account_dict.get("id"))
        if not self._try_acquire_profile(aid):
            messagebox.showinfo("চলমান", "এই প্রোফাইলটি ইতিমধ্যে ব্যবহৃত হচ্ছে!")
            return

        def run():
            self.safe_update_status(aid, "⏳ Checking...", "#d29922")
            loop = get_thread_event_loop()
            try:
                fresh_map = {str(a.get("id")): a for a in profile_manager.load_accounts()}
                latest_acc = fresh_map.get(aid, account_dict)
                checker = FacebookAccountChecker()
                status = loop.run_until_complete(
                    checker.check_account_status(
                        account_id=aid,
                        fb_uid=latest_acc.get("fb_uid") or latest_acc.get("email") or "",
                        cookies_str=latest_acc.get("cookies", ""),
                        proxy=latest_acc.get("proxy"),
                        password=latest_acc.get("password", ""),
                        two_factor_secret=latest_acc.get("two_factor_secret", ""),
                    )
                )
                if status == "Live":
                    self.safe_update_status(aid, "🟢 Live", "#3fb950")
                    latest_accs = {str(a.get("id")): a for a in profile_manager.load_accounts()}
                    fresh_cookies = latest_accs.get(aid, {}).get("cookies", "") or latest_acc.get("cookies", "")
                    fetch_real_pages_from_profile(aid, fresh_cookies, latest_acc.get("proxy"), self.log_message)
                else:
                    self.after(0, self.refresh_active_view)
            finally:
                self._release_profile(aid)
                safely_close_loop(loop)

        threading.Thread(target=run, daemon=True).start()

    def trigger_check_all(self):
        self.stop_all_flag = False

        def run():
            cur_folder = self.selected_folder_var.get()
            accounts = profile_manager.load_accounts_by_folder(cur_folder)
            if not accounts:
                return
            self.log_message(f"ফোল্ডার '{cur_folder}'-এর মোট {len(accounts)}টি আইডি চেক শুরু হচ্ছে...", "warning")
            max_w = self._get_max_workers(3)

            with ThreadPoolExecutor(max_workers=max_w) as executor:
                def check_worker(acc):
                    if self.stop_all_flag:
                        return
                    aid = str(acc.get("id"))
                    if not self._try_acquire_profile(aid):
                        return
                    self.safe_update_status(aid, "⏳ Checking...", "#d29922")
                    loop = get_thread_event_loop()
                    try:
                        checker = FacebookAccountChecker()
                        status = loop.run_until_complete(
                            checker.check_account_status(
                                account_id=aid,
                                fb_uid=acc.get("fb_uid") or acc.get("email") or "",
                                cookies_str=acc.get("cookies", ""),
                                proxy=acc.get("proxy"),
                                password=acc.get("password", ""),
                                two_factor_secret=acc.get("two_factor_secret", ""),
                            )
                        )
                        if status == "Live":
                            self.safe_update_status(aid, "🟢 Live", "#3fb950")
                        elif status == "Checkpoint":
                            self.safe_update_status(aid, "🟡 Checkpoint", "#d29922")
                        elif status in ("Dead", "LoginRequired", "WrongPassword"):
                            self.safe_update_status(aid, f"🔴 {status}", "#da3633")
                        else:
                            self.safe_update_status(aid, f"🟠 {status}", "#d29922")
                    finally:
                        self._release_profile(aid)
                        safely_close_loop(loop)

                futures = [executor.submit(check_worker, acc) for acc in accounts if not self.stop_all_flag]
                for f in as_completed(futures):
                    try:
                        f.result()
                    except Exception:
                        pass

            self.log_message("সব আইডির ভেরিফিকেশন সম্পন্ন হয়েছে!", "success")
            self.after(0, self.refresh_active_view)
            gc.collect()

        threading.Thread(target=run, daemon=True).start()

    def trigger_bulk_import(self):
        file_path = filedialog.askopenfilename(
            title="আইডি ফাইল নির্বাচন করুন (Excel / CSV / TXT)",
            filetypes=[
                ("All Supported Files", "*.txt *.csv *.xlsx *.xls"),
                ("Excel Files", "*.xlsx *.xls"),
                ("Text/CSV Files", "*.txt *.csv"),
            ],
        )
        if not file_path:
            return

        if file_path.lower().endswith(".txt"):
            added, msg = profile_manager.import_accounts_from_text(file_path, "New IDs")
            self.log_message(msg, "success" if added > 0 else "warning")
            self.selected_folder_var.set("New IDs")
            self.show_profile_manager_view()
            return

        def clean_val(val):
            return "" if pd.isna(val) or str(val).strip().lower() == "nan" else str(val).strip()

        def pick_first(row_obj, keys):
            for k in keys:
                val = clean_val(row_obj.get(k, ""))
                if val:
                    return val
            return ""

        new_accounts = []
        is_excel = file_path.lower().endswith((".xlsx", ".xls"))
        try:
            if is_excel:
                df = pd.read_excel(file_path, dtype=str, keep_default_na=False)
            else:
                try:
                    df = pd.read_csv(file_path, encoding="utf-8-sig", dtype=str, keep_default_na=False)
                except Exception:
                    df = pd.read_csv(file_path, encoding="latin1", dtype=str, keep_default_na=False)

            cols = [str(c).strip().lower() for c in df.columns]
            has_known_header = any(k in cols for k in ["uid", "fb_uid", "id", "password", "pass", "cookies", "cookie"])
            if has_known_header:
                df.columns = cols
                for _, row in df.iterrows():
                    new_accounts.append(
                        {
                            "uid": pick_first(row, ["uid", "fb_uid", "id", "email"]),
                            "password": pick_first(row, ["password", "pass"]),
                            "cookies": pick_first(row, ["cookies", "cookie"]),
                            "proxy": pick_first(row, ["proxy"]),
                            "two_factor_secret": pick_first(row, ["two_factor_secret", "2fa", "secret"]),
                        }
                    )
            elif is_excel:
                df_raw = pd.read_excel(file_path, header=None, dtype=str, keep_default_na=False)
                for _, row in df_raw.iterrows():
                    vals = [clean_val(v) for v in row.tolist()]
                    if not any(vals):
                        continue
                    new_accounts.append(
                        {
                            "uid": vals[0] if len(vals) > 0 else "",
                            "password": vals[1] if len(vals) > 1 else "",
                            "cookies": vals[2] if len(vals) > 2 else "",
                            "proxy": vals[3] if len(vals) > 3 else "",
                            "two_factor_secret": vals[4] if len(vals) > 4 else "",
                        }
                    )
            else:
                added, msg = profile_manager.import_accounts_from_text(file_path, "New IDs")
                self.log_message(msg, "success" if added > 0 else "warning")
                self.selected_folder_var.set("New IDs")
                self.show_profile_manager_view()
                return
        except Exception as e:
            self.log_message(f"❌ Bulk Import Error: {e}", "error")
            return

        if not new_accounts:
            messagebox.showwarning("Warning", "ফাইল থেকে কোনো বৈধ ডেটা পাওয়া যায়নি!")
            return

        with profile_manager.db_lock:
            accounts = profile_manager.load_accounts()
            next_num = get_next_profile_number(accounts)
            for idx, acc in enumerate(new_accounts):
                current_profile_num = next_num + idx
                accounts.append(
                    {
                        "id": f"user_{int(time.time() * 1000) % 1000000}_{current_profile_num}",
                        "name": f"Profile-{current_profile_num}",
                        "fb_uid": acc["uid"],
                        "password": acc["password"],
                        "two_factor_secret": acc.get("two_factor_secret", ""),
                        "cookies": acc["cookies"],
                        "proxy": acc["proxy"],
                        "status": "Unchecked",
                        "folder": "New IDs",
                        "pages": [],
                    }
                )
            profile_manager.save_accounts(accounts)
        self.log_message(f"সফলভাবে {len(new_accounts)}টি অ্যাকাউন্ট 'New IDs' ফোল্ডারে যুক্ত করা হয়েছে!", "success")
        self.selected_folder_var.set("New IDs")
        self.show_profile_manager_view()

    def open_bulk_manual_dialog(self):
        dialog = ctk.CTkToplevel(self)
        dialog.title("বাল্ক ইনপুট (New IDs ফোল্ডারে সেভ হবে)")
        dialog.geometry("700x560")
        dialog.attributes("-topmost", True)
        dialog.configure(fg_color="#0a0d12")

        ctk.CTkLabel(dialog, text="Bulk Manual ID / Cookie Import", font=ctk.CTkFont(size=16, weight="bold")).pack(pady=(12, 4))
        boxes_frame = ctk.CTkFrame(dialog, fg_color="transparent")
        boxes_frame.pack(fill="both", expand=True, padx=20, pady=5)
        boxes_frame.grid_columnconfigure((0, 1), weight=1)

        ctk.CTkLabel(boxes_frame, text="🍪 Cookies Box:", font=ctk.CTkFont(size=11, weight="bold")).grid(
            row=0, column=0, sticky="w", padx=5
        )
        txt_cookies = ctk.CTkTextbox(boxes_frame, height=300, font=ctk.CTkFont(family="Consolas", size=10))
        txt_cookies.grid(row=1, column=0, sticky="nsew", padx=5)

        ctk.CTkLabel(boxes_frame, text="🔑 Passwords Box (uid|pass বা uid|pass|2fa):", font=ctk.CTkFont(size=11, weight="bold")).grid(
            row=0, column=1, sticky="w", padx=5
        )
        txt_passwords = ctk.CTkTextbox(boxes_frame, height=300, font=ctk.CTkFont(family="Consolas", size=10))
        txt_passwords.grid(row=1, column=1, sticky="nsew", padx=5)

        def save_and_create():
            c_lines = [l.strip() for l in txt_cookies.get("1.0", "end").splitlines() if l.strip()]
            p_lines = [l.strip() for l in txt_passwords.get("1.0", "end").splitlines() if l.strip()]
            total_count = max(len(c_lines), len(p_lines))
            if total_count == 0:
                messagebox.showwarning("Warning", "কুকিজ বা পাসওয়ার্ড বক্সে তথ্য দিন!")
                return

            with profile_manager.db_lock:
                accounts = profile_manager.load_accounts()
                next_num = get_next_profile_number(accounts)
                for idx in range(total_count):
                    cookie_val = c_lines[idx] if idx < len(c_lines) else ""
                    pwd_val = p_lines[idx] if idx < len(p_lines) else ""
                    uid_str, pass_str, secret_str = "", pwd_val, ""
                    if "|" in pwd_val:
                        parts = [x.strip() for x in pwd_val.split("|")]
                        uid_str = parts[0] if len(parts) > 0 else ""
                        pass_str = parts[1] if len(parts) > 1 else ""
                        secret_str = parts[2] if len(parts) > 2 else ""
                    num = next_num + idx
                    accounts.append(
                        {
                            "id": f"user_{int(time.time() * 1000) % 1000000}_{num}",
                            "name": f"Profile-{num}",
                            "fb_uid": uid_str,
                            "password": pass_str,
                            "two_factor_secret": secret_str,
                            "cookies": cookie_val,
                            "proxy": "",
                            "status": "Unchecked",
                            "folder": "New IDs",
                            "pages": [],
                        }
                    )
                profile_manager.save_accounts(accounts)
            self.log_message(f"সফলভাবে {total_count}টি নতুন প্রোফাইল 'New IDs' ফোল্ডারে সেভ হয়েছে!", "success")
            dialog.destroy()
            self.selected_folder_var.set("New IDs")
            self.show_profile_manager_view()

        ctk.CTkButton(dialog, text="📥 Create Profiles & Save", height=38, fg_color="#238636", command=save_and_create).pack(
            fill="x", padx=25, pady=15
        )

    def open_add_profile_dialog(self):
        dialog = ctk.CTkToplevel(self)
        dialog.title("নতুন ফেসবুক প্রোফাইল যোগ করুন")
        dialog.geometry("450x530")
        dialog.attributes("-topmost", True)

        ctk.CTkLabel(dialog, text="Add Facebook Account Profile", font=ctk.CTkFont(size=16, weight="bold")).pack(pady=10)
        entry_name = ctk.CTkEntry(dialog, placeholder_text="প্রোফাইল নাম", width=360)
        entry_name.pack(pady=5)
        entry_uid = ctk.CTkEntry(dialog, placeholder_text="Facebook ID / UID / Phone", width=360)
        entry_uid.pack(pady=5)
        entry_pass = ctk.CTkEntry(dialog, placeholder_text="Password", width=360, show="*")
        entry_pass.pack(pady=5)
        entry_2fa = ctk.CTkEntry(dialog, placeholder_text="2FA Secret Key (ঐচ্ছিক)", width=360)
        entry_2fa.pack(pady=5)
        ctk.CTkLabel(dialog, text="Facebook Cookies:", font=ctk.CTkFont(size=11), text_color="#8b949e").pack(
            anchor="w", padx=45, pady=(5, 0)
        )
        entry_cookies = ctk.CTkTextbox(dialog, width=360, height=80)
        entry_cookies.pack(pady=5)
        entry_proxy = ctk.CTkEntry(dialog, placeholder_text="Proxy (ঐচ্ছিক)", width=360)
        entry_proxy.pack(pady=5)

        def save():
            with profile_manager.db_lock:
                accounts = profile_manager.load_accounts()
                next_num = get_next_profile_number(accounts)
                name = entry_name.get().strip() or f"Profile-{next_num}"
                target_f = self.selected_folder_var.get() if self.selected_folder_var.get() != "All" else "Main"
                accounts.append(
                    {
                        "id": f"user_{int(time.time() * 1000) % 1000000}_{next_num}",
                        "name": name,
                        "fb_uid": entry_uid.get().strip(),
                        "password": entry_pass.get().strip(),
                        "two_factor_secret": entry_2fa.get().strip(),
                        "cookies": entry_cookies.get("1.0", "end").strip(),
                        "proxy": entry_proxy.get().strip(),
                        "status": "Unchecked",
                        "folder": target_f,
                        "pages": [],
                    }
                )
                profile_manager.save_accounts(accounts)
            self.log_message(f"প্রোফাইল '{name}' সংরক্ষিত হয়েছে।", "success")
            dialog.destroy()
            self.show_profile_manager_view()

        ctk.CTkButton(dialog, text="Save Profile", fg_color="#1f6feb", command=save, width=360, height=32).pack(pady=12)

    def create_stat_card(self, parent, col, title, value):
        card = ctk.CTkFrame(parent, fg_color="#11151c", corner_radius=8, border_width=1, border_color="#21262d")
        card.grid(row=0, column=col, sticky="nsew", padx=4)
        ctk.CTkLabel(card, text=title, font=ctk.CTkFont(size=11), text_color="#8b949e").pack(anchor="w", padx=12, pady=(10, 0))
        ctk.CTkLabel(card, text=value, font=ctk.CTkFont(size=18, weight="bold")).pack(anchor="w", padx=12, pady=(4, 10))

    def setup_bottom_statusbar(self):
        status_bar = ctk.CTkFrame(self, height=25, fg_color="#11151c", corner_radius=0)
        status_bar.pack(side="bottom", fill="x")
        ctk.CTkLabel(
            status_bar,
            text="Ready | ১৯-২০ Team Enterprise Anti-Detect Engine Active",
            font=ctk.CTkFont(size=10),
            text_color="#8b949e",
        ).pack(side="left", padx=10)

    def refresh_active_view(self, *args):
        views = {
            "Profile Manager": self.show_profile_manager_view,
            "Automation Bots": self.show_automation_bots_view,
            "Page Manager": self.show_page_manager_view,
            "Dashboard": self.show_dashboard_view,
            "Auto Reply": self.show_auto_reply_view,
        }
        view_fn = views.get(self.current_page)
        if view_fn:
            view_fn()


def start_application():
    while True:
        is_valid, msg, hwid, expiry = LicenseManager.check_license_online()
        if is_valid:
            app = NineteenTwentyTeamApp(license_info={"expiry": expiry, "status": "Active"})
            app.mainloop()
            return

        retry_requested = [False]
        auth_win = ctk.CTk()
        auth_win.title("১৯-২০ Team - License Activation")
        auth_win.geometry("500x300")
        auth_win.resizable(False, False)
        auth_win.configure(fg_color="#0a0d12")

        ctk.CTkLabel(
            auth_win, text="১৯-২০ Team Activation", font=ctk.CTkFont(size=20, weight="bold"), text_color="#1f6feb"
        ).pack(pady=(25, 5))
        ctk.CTkLabel(auth_win, text=msg, font=ctk.CTkFont(size=12), text_color="#da3633").pack(pady=(0, 15))

        hwid_entry = ctk.CTkEntry(auth_win, width=420, height=36, font=ctk.CTkFont(size=11))
        hwid_entry.insert(0, hwid)
        hwid_entry.configure(state="readonly")
        hwid_entry.pack(pady=8)

        def copy_hwid():
            auth_win.clipboard_clear()
            auth_win.clipboard_append(hwid)
            messagebox.showinfo("কপি হয়েছে", "HWID ক্লিপবোর্ডে কপি হয়েছে!")

        def recheck_license():
            retry_requested[0] = True
            auth_win.destroy()

        btn_box = ctk.CTkFrame(auth_win, fg_color="transparent")
        btn_box.pack(pady=12)
        ctk.CTkButton(btn_box, text="📋 Copy HWID", width=140, fg_color="#1f6feb", command=copy_hwid).pack(
            side="left", padx=6
        )
        ctk.CTkButton(btn_box, text="🔄 Check Again", width=140, fg_color="#238636", command=recheck_license).pack(
            side="left", padx=6
        )

        auth_win.mainloop()
        if not retry_requested[0]:
            return


def _disable_windows_terminal():
    """Windows-এ টুলস ওপেন করার সময় আসা অপ্রয়োজনীয় টার্মিনাল/কনসোল উইন্ডো বন্ধ ও হাইড করে"""
    if sys.platform != "win32":
        return
    try:
        kernel32 = ctypes.windll.kernel32
        user32 = ctypes.windll.user32
        hwnd = kernel32.GetConsoleWindow()
        if hwnd:
            try:
                proc_list = (ctypes.c_uint * 2)()
                if kernel32.GetConsoleProcessList(proc_list, 2) <= 1:
                    user32.ShowWindow(hwnd, 0)
            except Exception:
                pass
        kernel32.FreeConsole()
    except Exception:
        pass


if __name__ == "__main__":
    multiprocessing.freeze_support()

    if getattr(sys, "frozen", False):
        os.chdir(os.path.dirname(sys.executable))
    else:
        os.chdir(os.path.dirname(os.path.abspath(__file__)))

    if sys.platform == "win32":
        mutex_name = "1920_Facebook_Studio_Unique_Mutex"
        kernel32 = ctypes.windll.kernel32
        _global_mutex = kernel32.CreateMutexW(None, False, mutex_name)
        if kernel32.GetLastError() == 183:
            sys.exit(0)
        _disable_windows_terminal()
        try:
            asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())
        except Exception:
            pass

    auto_trim_log_files(max_mb=2.0, keep_lines=500)

    if sys.platform == "win32" or sys.stdout is None:
        try:
            log_fp = open("app_runtime.log", "a", encoding="utf-8", errors="ignore", buffering=1)
            sys.stdout = log_fp
            sys.stderr = log_fp
        except Exception:
            try:
                devnull_fp = open(os.devnull, "w", encoding="utf-8")
                sys.stdout = devnull_fp
                sys.stderr = devnull_fp
            except Exception:
                pass
    elif sys.stderr is None:
        sys.stderr = sys.stdout

    setup_playwright_env()
    start_application()