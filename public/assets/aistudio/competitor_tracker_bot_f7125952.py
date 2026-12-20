import os
import re
import sys
import gc
import time
import random
import asyncio
import logging
import threading
import urllib.parse
from tkinter import filedialog
import customtkinter as ctk
from playwright.async_api import async_playwright
import profile_manager
from login_bot import FacebookLoginBot
from utils import (
    cleanup_profile_locks,
    format_proxy,
    append_textbox_line,
    auto_trim_log_files,
    safely_close_loop,
    DEFAULT_USER_AGENT,
    STEALTH_INIT_SCRIPT,
)

if sys.platform == "win32":
    try:
        asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())
    except Exception:
        pass


class FacebookStudioApp(ctk.CTkToplevel):
    """Meta Business Suite Bulk Video, Reels & Story Uploader Studio (Page Switch + 100% Upload Progress + Dashboard Stats)"""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.withdraw()
        self.protocol("WM_DELETE_WINDOW", self.withdraw)

        self.title("১৯-২০ Facebook Studio - Meta Business Suite Video, Reels & Story Uploader Pro")
        self.geometry("1120x820")
        self.minsize(980, 700)

        self.is_tracking = False
        self._bot_thread = None
        self.is_paused = threading.Event()
        self.is_paused.set()

        self.login_helper = FacebookLoginBot()
        self.stat_scanned = 0
        self.stat_success = 0
        self.stat_errors = 0
        self.stats_lock = threading.Lock()
        self.all_accounts = []

        self.setup_ui()
        self.load_accounts_to_dropdown()

    def setup_ui(self):
        self.sidebar_frame = ctk.CTkFrame(self, width=205, corner_radius=0, fg_color="#11151c")
        self.sidebar_frame.pack(side="left", fill="y")

        ctk.CTkLabel(
            self.sidebar_frame,
            text="⚡ META STUDIO",
            font=ctk.CTkFont(size=16, weight="bold"),
            text_color="#00e5ff",
        ).pack(padx=15, pady=(20, 12))

        ctk.CTkButton(
            self.sidebar_frame,
            text="🎬 Video, Reels & Story",
            fg_color="#1f6feb",
            hover_color="#388bfd",
            height=34,
            font=ctk.CTkFont(size=12, weight="bold"),
        ).pack(padx=15, pady=6, fill="x")

        ctk.CTkButton(
            self.sidebar_frame,
            text="🔄 Reload Folders",
            fg_color="#21262d",
            hover_color="#30363d",
            command=self.load_accounts_to_dropdown,
            height=32,
        ).pack(padx=15, pady=6, fill="x")

        ctk.CTkButton(
            self.sidebar_frame,
            text="🧹 Clean Storage",
            fg_color="#2ea043",
            hover_color="#238636",
            command=self.clean_storage_now,
            height=32,
        ).pack(padx=15, pady=6, fill="x")

        self.auto_clean_var = ctk.BooleanVar(value=True)
        ctk.CTkCheckBox(
            self.sidebar_frame,
            text="Auto Clean After Run",
            variable=self.auto_clean_var,
            font=ctk.CTkFont(size=11),
            text_color="#8b949e",
        ).pack(padx=15, pady=(14, 6), anchor="w")

        self.main_frame = ctk.CTkFrame(self, fg_color="transparent")
        self.main_frame.pack(side="right", fill="both", expand=True, padx=14, pady=12)

        self.stats_frame = ctk.CTkFrame(self.main_frame, fg_color="transparent")
        self.stats_frame.pack(fill="x", pady=(0, 8))

        for title, attr, color in [
            ("🔍 Processed Pages", "lbl_scanned_val", "#3498db"),
            ("✅ Uploaded Success", "lbl_success_val", "#2ecc71"),
            ("⚠️ Errors / Failed", "lbl_errors_val", "#e74c3c"),
        ]:
            card = ctk.CTkFrame(self.stats_frame, corner_radius=6, fg_color="#1c2128", height=52)
            card.pack(side="left", fill="both", expand=True, padx=3)
            ctk.CTkLabel(card, text=title, font=ctk.CTkFont(size=11, weight="bold"), text_color="#8b949e").pack(pady=(4, 0))
            lbl = ctk.CTkLabel(card, text="0", font=ctk.CTkFont(size=16, weight="bold"), text_color=color)
            lbl.pack(pady=(0, 4))
            setattr(self, attr, lbl)

        self.settings_frame = ctk.CTkFrame(self.main_frame, height=44, fg_color="#161b22", corner_radius=6)
        self.settings_frame.pack(fill="x", pady=(0, 6))

        def add_setting_input(parent, label_text, default_val, width=42):
            ctk.CTkLabel(parent, text=label_text, font=ctk.CTkFont(size=10), text_color="#c9d1d9").pack(
                side="left", padx=(8, 2), pady=6
            )
            entry = ctk.CTkEntry(parent, width=width, height=26, justify="center")
            entry.insert(0, default_val)
            entry.pack(side="left", padx=2, pady=6)
            return entry

        self.thread_entry = add_setting_input(self.settings_frame, "Threads:", "2")
        self.delay_min_entry = add_setting_input(self.settings_frame, "Delay(s):", "3", 36)
        self.delay_max_entry = add_setting_input(self.settings_frame, "-", "6", 36)

        ctk.CTkLabel(self.settings_frame, text="Video Assign:", font=ctk.CTkFont(size=10), text_color="#c9d1d9").pack(
            side="left", padx=(10, 4)
        )
        self.video_assign_mode = ctk.CTkComboBox(
            self.settings_frame,
            values=["All Selected / Page", "Rotate 1 / Page"],
            width=145,
            height=26,
        )
        self.video_assign_mode.set("All Selected / Page")
        self.video_assign_mode.pack(side="left", padx=2)

        self.headless_var = ctk.BooleanVar(value=False)
        ctk.CTkCheckBox(
            self.settings_frame,
            text="🚀 Background (Headless)",
            variable=self.headless_var,
            font=ctk.CTkFont(size=11, weight="bold"),
            text_color="#00ffcc",
        ).pack(side="right", padx=10)

        self.selection_frame = ctk.CTkFrame(self.main_frame, height=44, fg_color="#161b22", corner_radius=6)
        self.selection_frame.pack(fill="x", pady=(0, 8))

        ctk.CTkLabel(self.selection_frame, text="📁 Target Folder:", font=ctk.CTkFont(weight="bold", size=11)).pack(
            side="left", padx=(10, 4), pady=6
        )
        self.account_dropdown = ctk.CTkComboBox(
            self.selection_frame,
            values=["All Live Accounts"],
            width=260,
            height=28,
            command=lambda _v: self.handle_load_target_action(),
        )
        self.account_dropdown.pack(side="left", padx=5, pady=6)

        ctk.CTkButton(
            self.selection_frame,
            text="📂 Load Folder",
            fg_color="#1f6feb",
            width=105,
            height=28,
            command=self.handle_load_target_action,
        ).pack(side="left", padx=4, pady=6)

        self.lbl_folder_summary = ctk.CTkLabel(
            self.selection_frame,
            text="IDs: 0 | Pages: 0",
            font=ctk.CTkFont(size=11, weight="bold"),
            text_color="#58a6ff",
        )
        self.lbl_folder_summary.pack(side="right", padx=12)

        self.input_scroll = ctk.CTkScrollableFrame(self.main_frame, fg_color="#161b22", corner_radius=8)
        self.input_scroll.pack(fill="both", expand=True, pady=(0, 8))

        vid_card = ctk.CTkFrame(self.input_scroll, fg_color="#0d1117", border_width=1, border_color="#30363d", corner_radius=8)
        vid_card.pack(fill="x", padx=6, pady=6)

        vid_head = ctk.CTkFrame(vid_card, fg_color="transparent")
        vid_head.pack(fill="x", padx=10, pady=(8, 4))

        self.enable_video_var = ctk.BooleanVar(value=True)
        ctk.CTkCheckBox(
            vid_head,
            text="📹 Meta Business Suite Video Upload (পেজ সুইচ করে ভিডিও আপলোড)",
            variable=self.enable_video_var,
            font=ctk.CTkFont(size=12, weight="bold"),
            text_color="#00e5ff",
        ).pack(side="left")

        ctk.CTkLabel(vid_head, text="Format:", font=ctk.CTkFont(size=10), text_color="#8b949e").pack(
            side="left", padx=(16, 4)
        )
        self.post_format_opt = ctk.CTkComboBox(
            vid_head,
            values=["Meta Suite Post (Video)", "Meta Suite Reel"],
            width=175,
            height=26,
        )
        self.post_format_opt.set("Meta Suite Post (Video)")
        self.post_format_opt.pack(side="left")

        ctk.CTkButton(
            vid_head,
            text="✕ Clear",
            width=60,
            height=26,
            fg_color="#30363d",
            command=lambda: self.video_paths_box.delete("1.0", "end"),
        ).pack(side="right", padx=4)

        ctk.CTkButton(
            vid_head,
            text="🎞️ Select Videos (Multi)",
            width=155,
            height=26,
            fg_color="#238636",
            hover_color="#2ea043",
            command=self.browse_multiple_videos,
        ).pack(side="right", padx=4)

        ctk.CTkLabel(
            vid_card,
            text="Selected Video Files (এক সাথে একাধিক ভিডিও সিলেক্ট বা পাথ দিন - প্রতি লাইনে একটি):",
            font=ctk.CTkFont(size=10),
            text_color="#8b949e",
            anchor="w",
        ).pack(fill="x", padx=10, pady=(2, 2))
        self.video_paths_box = ctk.CTkTextbox(vid_card, height=58, font=ctk.CTkFont(family="Consolas", size=10), fg_color="#161b22")
        self.video_paths_box.pack(fill="x", padx=10, pady=(0, 6))

        ctk.CTkLabel(
            vid_card,
            text="Video Caption / Text & Link (ভিডিওর সাথে যে টেক্সট ও লিংক যাবে):",
            font=ctk.CTkFont(size=10),
            text_color="#8b949e",
            anchor="w",
        ).pack(fill="x", padx=10, pady=(2, 2))
        self.video_caption_box = ctk.CTkTextbox(vid_card, height=52, font=ctk.CTkFont(size=11), fg_color="#161b22")
        self.video_caption_box.pack(fill="x", padx=10, pady=(0, 8))

        story_card = ctk.CTkFrame(self.input_scroll, fg_color="#0d1117", border_width=1, border_color="#30363d", corner_radius=8)
        story_card.pack(fill="x", padx=6, pady=6)

        story_head = ctk.CTkFrame(story_card, fg_color="transparent")
        story_head.pack(fill="x", padx=10, pady=(8, 4))

        self.enable_story_var = ctk.BooleanVar(value=False)
        ctk.CTkCheckBox(
            story_head,
            text="📖 Enable Story Upload (ভিডিও + স্টোরি / আলাদা মিডিয়া + টেক্সট ও লিংক)",
            variable=self.enable_story_var,
            font=ctk.CTkFont(size=12, weight="bold"),
            text_color="#ffd600",
        ).pack(side="left")

        ctk.CTkButton(
            story_head,
            text="✕ Clear",
            width=60,
            height=26,
            fg_color="#30363d",
            command=lambda: self.story_paths_box.delete("1.0", "end"),
        ).pack(side="right", padx=4)

        ctk.CTkButton(
            story_head,
            text="🖼️ Select Story Video / Photo",
            width=180,
            height=26,
            fg_color="#8957e5",
            hover_color="#a371f7",
            command=self.browse_story_media,
        ).pack(side="right", padx=4)

        ctk.CTkLabel(
            story_card,
            text="Story Video / Image Files (ফাঁকা রাখলে সিলেক্ট করা ভিডিওগুলোই স্টোরিতে যাবে):",
            font=ctk.CTkFont(size=10),
            text_color="#8b949e",
            anchor="w",
        ).pack(fill="x", padx=10, pady=(2, 2))
        self.story_paths_box = ctk.CTkTextbox(story_card, height=52, font=ctk.CTkFont(family="Consolas", size=10), fg_color="#161b22")
        self.story_paths_box.pack(fill="x", padx=10, pady=(0, 6))

        story_meta_row = ctk.CTkFrame(story_card, fg_color="transparent")
        story_meta_row.pack(fill="x", padx=10, pady=(2, 8))
        story_meta_row.grid_columnconfigure((0, 1), weight=1)

        ctk.CTkLabel(story_meta_row, text="Story Title / Text:", font=ctk.CTkFont(size=10), text_color="#8b949e", anchor="w").grid(
            row=0, column=0, sticky="w", padx=(0, 6)
        )
        ctk.CTkLabel(story_meta_row, text="Story Link (URL):", font=ctk.CTkFont(size=10), text_color="#8b949e", anchor="w").grid(
            row=0, column=1, sticky="w", padx=(6, 0)
        )

        self.story_title_entry = ctk.CTkEntry(
            story_meta_row, height=28, fg_color="#161b22", placeholder_text="স্টোরির টাইটেল বা টেক্সট লিখুন..."
        )
        self.story_title_entry.grid(row=1, column=0, sticky="ew", padx=(0, 6), pady=(2, 0))

        self.story_link_entry = ctk.CTkEntry(
            story_meta_row, height=28, fg_color="#161b22", placeholder_text="https://example.com (ঐচ্ছিক)"
        )
        self.story_link_entry.grid(row=1, column=1, sticky="ew", padx=(6, 0), pady=(2, 0))

        self.btn_frame = ctk.CTkFrame(self.main_frame, fg_color="transparent")
        self.btn_frame.pack(fill="x", pady=(0, 6))

        self.btn_start = ctk.CTkButton(
            self.btn_frame,
            text="🚀 Start Upload Bot",
            fg_color="#2ea043",
            hover_color="#238636",
            height=34,
            font=ctk.CTkFont(size=12, weight="bold"),
            command=self.toggle_bot,
        )
        self.btn_start.pack(side="left", fill="x", expand=True, padx=(0, 4))

        self.btn_pause = ctk.CTkButton(
            self.btn_frame,
            text="⏸ Pause",
            fg_color="#b28f00",
            hover_color="#8c7000",
            height=34,
            font=ctk.CTkFont(size=12, weight="bold"),
            command=self.toggle_pause,
            state="disabled",
        )
        self.btn_pause.pack(side="left", fill="x", expand=True, padx=4)

        self.btn_stop = ctk.CTkButton(
            self.btn_frame,
            text="🛑 Stop",
            fg_color="#da3633",
            hover_color="#b62324",
            height=34,
            font=ctk.CTkFont(size=12, weight="bold"),
            command=self.stop_bot,
            state="disabled",
        )
        self.btn_stop.pack(side="left", fill="x", expand=True, padx=(4, 0))

        self.log_textbox = ctk.CTkTextbox(
            self.main_frame,
            height=145,
            fg_color="#090a10",
            text_color="#00ffcc",
            font=ctk.CTkFont(family="Consolas", size=10),
        )
        self.log_textbox.pack(fill="x")
        self.log_textbox.insert("1.0", "[System] Meta Business Suite Video, Reels & Story Uploader প্রস্তুত...\n")
        self.log_textbox.configure(state="disabled")

    def browse_multiple_videos(self):
        paths = filedialog.askopenfilenames(
            title="এক সাথে এক বা একাধিক ভিডিও সিলেক্ট করুন",
            filetypes=[
                ("Video Files", "*.mp4 *.mov *.avi *.mkv *.webm *.flv *.m4v"),
                ("All Files", "*.*"),
            ],
        )
        if paths:
            existing = [p.strip() for p in self.video_paths_box.get("1.0", "end").splitlines() if p.strip()]
            for p in paths:
                norm_p = os.path.abspath(p)
                if norm_p not in existing:
                    existing.append(norm_p)
            self.video_paths_box.delete("1.0", "end")
            self.video_paths_box.insert("1.0", "\n".join(existing))
            self.enable_video_var.set(True)
            self.log_message(f"🎞️ মোট {len(existing)}টি ভিডিও আপলোডের জন্য সিলেক্ট হয়েছে।", "info")

    def browse_story_media(self):
        paths = filedialog.askopenfilenames(
            title="স্টোরির জন্য ভিডিও বা ছবি সিলেক্ট করুন",
            filetypes=[
                ("Media Files", "*.mp4 *.mov *.m4v *.avi *.jpg *.jpeg *.png *.webp"),
                ("Video Files", "*.mp4 *.mov *.m4v *.avi"),
                ("Image Files", "*.jpg *.jpeg *.png *.webp"),
                ("All Files", "*.*"),
            ],
        )
        if paths:
            existing = [p.strip() for p in self.story_paths_box.get("1.0", "end").splitlines() if p.strip()]
            for p in paths:
                norm_p = os.path.abspath(p)
                if norm_p not in existing:
                    existing.append(norm_p)
            self.story_paths_box.delete("1.0", "end")
            self.story_paths_box.insert("1.0", "\n".join(existing))
            self.enable_story_var.set(True)
            self.log_message(f"📖 স্টোরির জন্য মোট {len(existing)}টি মিডিয়া ফাইল সিলেক্ট হয়েছে।", "info")

    def clean_storage_now(self):
        if self.is_tracking:
            self.log_message("⚠️ বট চলাকালীন স্টোরেজ ক্লিন করা নিরাপদ নয়—আগে Stop করুন বা কাজ শেষে অটো ক্লিন হবে।", "warning")
            return

        def _worker():
            freed = profile_manager.clean_cache_storage()
            auto_trim_log_files(max_mb=2.0, keep_lines=500)
            gc.collect()
            self.log_message(f"🧹 স্টোরেজ ক্লিনার সম্পন্ন: {freed} MB ব্রাউজার ক্যাশ ও পুরোনো লগ পরিষ্কার হয়েছে!", "success")

        threading.Thread(target=_worker, daemon=True).start()

    def _inc_stat(self, scanned=0, success=0, errors=0):
        with self.stats_lock:
            self.stat_scanned += int(scanned)
            self.stat_success += int(success)
            self.stat_errors += int(errors)
        self.update_stats_ui()

    def update_stats_ui(self):
        def _update():
            if self.winfo_exists():
                with self.stats_lock:
                    sc, su, er = self.stat_scanned, self.stat_success, self.stat_errors
                self.lbl_scanned_val.configure(text=str(sc))
                self.lbl_success_val.configure(text=str(su))
                self.lbl_errors_val.configure(text=str(er))

        try:
            if threading.current_thread() is threading.main_thread():
                _update()
            elif self.winfo_exists():
                self.after(0, _update)
        except Exception:
            pass

    def log_message(self, message, level="info"):
        formatted_msg = f"{time.strftime('[%H:%M:%S]')} {message}\n"
        try:
            if level == "error":
                logging.error(message)
            else:
                logging.info(message)
        except Exception:
            pass

        try:
            if sys.stdout is not None:
                sys.stdout.write(formatted_msg)
                sys.stdout.flush()
        except Exception:
            pass

        def _log():
            if not self.winfo_exists():
                return
            try:
                append_textbox_line(self.log_textbox, formatted_msg, max_lines=450)
            except Exception:
                pass

        try:
            if threading.current_thread() is threading.main_thread():
                _log()
            elif self.winfo_exists():
                self.after(0, _log)
        except Exception:
            pass

    def _resolve_target_accounts(self, selected_target):
        self.all_accounts = profile_manager.load_accounts()
        if selected_target == "All Live Accounts":
            return [a for a in self.all_accounts if a.get("status") == "Live"]
        if selected_target.startswith("📁 Folder: "):
            folder_name = selected_target.replace("📁 Folder: ", "").strip()
            return [acc for acc in self.all_accounts if str(acc.get("folder", "Main")) == folder_name]
        return list(self.all_accounts)

    def load_accounts_to_dropdown(self):
        self.all_accounts = profile_manager.load_accounts()
        folders_set = set(profile_manager.get_all_folders())
        dropdown_options = ["All Live Accounts", "All Accounts"] + [f"📁 Folder: {f}" for f in sorted(folders_set)]
        self.account_dropdown.configure(values=dropdown_options)
        if self.account_dropdown.get() not in dropdown_options and dropdown_options:
            self.account_dropdown.set(dropdown_options[0])
        self.handle_load_target_action(quiet=True)

    def handle_load_target_action(self, quiet=False):
        selected_target = self.account_dropdown.get()
        target_accs = self._resolve_target_accounts(selected_target)
        acc_ids = {str(a.get("id")) for a in target_accs}
        all_pages = profile_manager.load_pages()
        matched_pages = [p for p in all_pages if str(p.get("owner_id")) in acc_ids]

        if hasattr(self, "lbl_folder_summary") and self.lbl_folder_summary.winfo_exists():
            self.lbl_folder_summary.configure(text=f"IDs: {len(target_accs)} | Saved Pages: {len(matched_pages)}")

        if not quiet:
            self.log_message(
                f"📂 '{selected_target}' লোড হয়েছে -> {len(target_accs)}টি অ্যাকাউন্ট, {len(matched_pages)}টি সেভড পেজ।",
                "info",
            )

    def toggle_bot(self):
        if self.is_tracking or (self._bot_thread and self._bot_thread.is_alive()):
            self.log_message("⚠️ আগের সেশন এখনো বন্ধ হচ্ছে, একটু অপেক্ষা করুন।", "warning")
            return

        selected_target = self.account_dropdown.get()
        target_accounts = self._resolve_target_accounts(selected_target)
        if not target_accounts:
            self.log_message(f"❌ '{selected_target}'-এ কোনো অ্যাকাউন্ট পাওয়া যায়নি!", "error")
            return

        do_video = bool(self.enable_video_var.get())
        do_story = bool(self.enable_story_var.get())
        if not do_video and not do_story:
            self.log_message("❌ অনুগ্রহ করে অন্তত 'Video Upload' অথবা 'Story Upload' চালু করুন!", "error")
            return

        video_files = [
            p.strip().strip('"').strip("'")
            for p in self.video_paths_box.get("1.0", "end").splitlines()
            if p.strip()
        ]
        valid_videos = [p for p in video_files if os.path.isfile(p)]
        if do_video:
            if not video_files:
                self.log_message("❌ Video Upload চালু আছে কিন্তু কোনো ভিডিও সিলেক্ট করা হয়নি!", "error")
                return
            if not valid_videos:
                self.log_message("❌ সিলেক্ট করা ভিডিও ফাইলগুলো ডিস্কে পাওয়া যায়নি! সঠিক ফাইল সিলেক্ট করুন।", "error")
                return
            if len(valid_videos) < len(video_files):
                self.log_message(
                    f"⚠️ {len(video_files) - len(valid_videos)}টি ভিডিও পাথ সঠিক নয়, বাকি {len(valid_videos)}টি নিয়ে কাজ হবে।",
                    "warning",
                )

        story_files = [
            p.strip().strip('"').strip("'")
            for p in self.story_paths_box.get("1.0", "end").splitlines()
            if p.strip()
        ]
        valid_stories = [p for p in story_files if os.path.isfile(p)]
        if do_story:
            if not story_files:
                if do_video and valid_videos:
                    valid_stories = list(valid_videos)
                    self.log_message("ℹ️ স্টোরির জন্য আলাদা ফাইল না দেওয়ায় সিলেক্ট করা ভিডিওগুলোই স্টোরিতে ছাড়া হবে।", "info")
                else:
                    self.log_message("❌ Story Upload চালু আছে কিন্তু কোনো স্টোরি ভিডিও/ছবি সিলেক্ট করা হয়নি!", "error")
                    return
            elif not valid_stories:
                self.log_message("❌ সিলেক্ট করা স্টোরি মিডিয়া ফাইল ডিস্কে পাওয়া যায়নি!", "error")
                return

        video_caption = self.video_caption_box.get("1.0", "end").strip()
        post_format = self.post_format_opt.get()
        video_assign = self.video_assign_mode.get()
        story_title = self.story_title_entry.get().strip()
        story_link = self.story_link_entry.get().strip()
        auto_clean = bool(self.auto_clean_var.get())

        try:
            max_threads = max(1, int(self.thread_entry.get().strip()))
            delay_min = max(0.5, float(self.delay_min_entry.get().strip()))
            delay_max = max(delay_min, float(self.delay_max_entry.get().strip()))
            is_headless = bool(self.headless_var.get())
        except ValueError:
            self.log_message("❌ Threads এবং Delay ঘরে সঠিক সংখ্যা দিন!", "error")
            return

        with self.stats_lock:
            self.stat_scanned = 0
            self.stat_success = 0
            self.stat_errors = 0
        self.update_stats_ui()

        self.is_tracking = True
        self.is_paused.set()
        self.btn_start.configure(state="disabled", fg_color="#555555")
        self.btn_pause.configure(state="normal", text="⏸ Pause", fg_color="#b28f00")
        self.btn_stop.configure(state="normal", fg_color="#da3633")

        def run_async_loop():
            if sys.platform == "win32":
                asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)
            try:
                loop.run_until_complete(
                    self.run_master_bot(
                        target_accounts=target_accounts,
                        do_video=do_video,
                        video_files=valid_videos,
                        video_caption=video_caption,
                        post_format=post_format,
                        video_assign=video_assign,
                        do_story=do_story,
                        story_files=valid_stories,
                        story_title=story_title,
                        story_link=story_link,
                        max_threads=max_threads,
                        delay_min=delay_min,
                        delay_max=delay_max,
                        is_headless=is_headless,
                        auto_clean=auto_clean,
                    )
                )
            except Exception as e:
                self.log_message(f"❌ Master Uploader Error: {e}", "error")
                self._inc_stat(errors=1)
                self.is_tracking = False
                self._finish_ui()
            finally:
                safely_close_loop(loop)

        self._bot_thread = threading.Thread(target=run_async_loop, daemon=True)
        self._bot_thread.start()

    def toggle_pause(self):
        if self.is_paused.is_set():
            self.is_paused.clear()
            self.btn_pause.configure(text="▶ Resume", fg_color="#1f6feb")
            self.log_message("⏸ বট সাময়িকভাবে পজ করা হয়েছে।", "warning")
        else:
            self.is_paused.set()
            self.btn_pause.configure(text="⏸ Pause", fg_color="#b28f00")
            self.log_message("▶ বট আবার চালু হয়েছে।", "info")

    def stop_bot(self):
        self.is_tracking = False
        self.is_paused.set()
        self.log_message("🛑 বট বন্ধ করার নির্দেশ দেওয়া হয়েছে...", "warning")

    def stop(self):
        self.stop_bot()

    async def _wait_if_paused(self):
        while not self.is_paused.is_set() and self.is_tracking:
            await asyncio.sleep(0.2)

    async def _interruptible_sleep(self, seconds):
        end_t = time.time() + max(0.0, seconds)
        while self.is_tracking and time.time() < end_t:
            await self._wait_if_paused()
            await asyncio.sleep(min(0.3, max(0.05, end_t - time.time())))

    async def _dismiss_popups(self, page):
        if not self.is_tracking or page.is_closed():
            return
        try:
            for _ in range(3):
                dismissed = await page.evaluate(
                    r"""() => {
                        const cookieBtn = document.querySelector(
                            'button[data-cookiebanner="accept_button"], ' +
                            'div[data-cookiebanner="accept_button"], ' +
                            '[data-testid="cookie-policy-manage-dialog-accept-button"]'
                        );
                        if (cookieBtn) {
                            const cr = cookieBtn.getBoundingClientRect();
                            if (cr.width > 0 && cr.height > 0) {
                                cookieBtn.click();
                                return true;
                            }
                        }

                        const dismissWords = [
                            'not now', 'maybe later', 'remind me later', 'remind later', 'no thanks',
                            'dismiss', 'got it', 'skip', 'skip tour', 'close', 'done', 'ok', 'okay',
                            'understand', 'i understand', 'allow all cookies', 'accept all', 'decline',
                            'reject', 'later', 'never mind', 'block', "don't allow", 'hide',
                            'leave', 'leave page', 'leave this page', 'discard',
                            'এখন নয়', 'এখন না', 'এড়িয়ে যান', 'এড়িয়ে যান', 'বাদ দিন', 'বন্ধ করুন',
                            'ঠিক আছে', 'বুঝেছি', 'পরে', 'বাতিল', 'সম্পন্ন', 'সব কুকি অনুমোদন করুন', 'ছেড়ে যান',
                            'ليس الآن', 'لاحقا', 'لاحقاً', 'تخطي', 'إغلاق', 'اغلاق', 'حسنا', 'حسناً',
                            'تم', 'موافق', 'فهمت', 'إلغاء', 'رفض', 'قبول الكل', 'السماح بملفات',
                            '×', '✕', '✖'
                        ];

                        const matchDismissText = (raw) => {
                            const t = (raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
                            if (!t || t.length > 45) return false;
                            return dismissWords.some(w => (w.length <= 4 ? t === w : (t === w || t.includes(w))));
                        };

                        const overlays = Array.from(document.querySelectorAll(
                            'div[role="tooltip"], div[data-testid*="nux" i], div[data-testid*="tour" i], ' +
                            'div[data-testid*="callout" i], div[data-testid*="popover" i], ' +
                            'div[role="status"], div[data-pagelet*="toast" i]'
                        ));
                        for (const tt of overlays) {
                            const tr = tt.getBoundingClientRect();
                            if (tr.width < 40 || tr.height < 24) continue;
                            if (tt.querySelector('input[type="file"], div[role="textbox"][contenteditable="true"], textarea')) continue;
                            const tBtns = Array.from(tt.querySelectorAll('div[role="button"], button, span[role="button"], a[role="button"]'));
                            for (const b of tBtns) {
                                const br = b.getBoundingClientRect();
                                if (br.width === 0 || br.height === 0) continue;
                                const lbl = (b.getAttribute('aria-label') || '').toLowerCase();
                                const txt = (b.innerText || '').trim().toLowerCase();
                                if (matchDismissText(txt) || matchDismissText(lbl) || (txt === '' && b.querySelector('svg') && br.width <= 44 && br.height <= 44)) {
                                    b.click();
                                    return true;
                                }
                            }
                        }

                        const dialogs = Array.from(document.querySelectorAll('div[role="dialog"], div[role="alertdialog"], div[aria-modal="true"]'));
                        for (const dlg of dialogs) {
                            const rect = dlg.getBoundingClientRect();
                            if (rect.width < 80 || rect.height < 50) continue;

                            if (dlg.querySelector(
                                'input[type="file"], div[role="textbox"][contenteditable="true"], textarea, ' +
                                'input[type="url"], input[type="search"], [role="listbox"], [role="option"], [role="menuitemradio"]'
                            )) {
                                continue;
                            }

                            const btns = Array.from(dlg.querySelectorAll('div[role="button"], button, span[role="button"]'));
                            for (const b of btns) {
                                const r = b.getBoundingClientRect();
                                if (r.width === 0 || r.height === 0) continue;
                                const lbl = (b.getAttribute('aria-label') || '').toLowerCase();
                                const txt = (b.innerText || '').trim().toLowerCase();
                                if (matchDismissText(txt) || matchDismissText(lbl)) {
                                    b.click();
                                    return true;
                                }
                            }

                            for (const b of btns) {
                                const r = b.getBoundingClientRect();
                                if (r.width < 16 || r.width > 52 || r.height < 16 || r.height > 52) continue;
                                const nearTop = (r.top - rect.top) < 80;
                                const nearCorner = (rect.right - r.right) < 80 || (r.left - rect.left) < 80;
                                const txt = (b.innerText || '').trim();
                                if (nearTop && nearCorner && (b.querySelector('svg') || txt === '×' || txt === '✕')) {
                                    b.click();
                                    return true;
                                }
                            }
                        }
                        return false;
                    }"""
                )
                if not dismissed:
                    break
                await asyncio.sleep(0.3)
        except Exception:
            pass

    @staticmethod
    def _extract_numeric_page_id(pg_info):
        if not isinstance(pg_info, dict):
            return ""
        pid = str(pg_info.get("page_id") or "").strip()
        if pid.isdigit() and len(pid) >= 5:
            return pid
        purl = str(pg_info.get("page_url") or "")
        m = re.search(r"[?&]id=(\d{5,})", purl)
        if m:
            return m.group(1)
        m2 = re.search(r"facebook\.com/(\d{5,})(?:[/?#]|$)", purl)
        if m2:
            return m2.group(1)
        return ""

    @staticmethod
    async def _get_i_user_cookie(page):
        try:
            for c in await page.context.cookies():
                if c.get("name") == "i_user" and c.get("value"):
                    return str(c.get("value")).strip()
        except Exception:
            pass
        return ""

    async def _discover_pages_in_browser(self, page, account_id):
        discovered = []
        try:
            await page.goto(
                "https://www.facebook.com/pages/?category=your_pages",
                wait_until="domcontentloaded",
                timeout=35000,
            )
            await asyncio.sleep(3.0)
            await self._dismiss_popups(page)

            raw_candidates = await page.evaluate(
                """() => {
                    const main = document.querySelector('div[role="main"]') || document.body;
                    const anchors = Array.from(main.querySelectorAll('a[href]'));
                    return anchors
                        .filter(a => !a.closest('[role="navigation"], [role="banner"]'))
                        .map(a => {
                            const r = a.getBoundingClientRect();
                            return {
                                text: (a.innerText || '').trim(),
                                href: (a.getAttribute('href') || '').trim(),
                                visible: r.width > 0 && r.height > 0
                            };
                        });
                }"""
            )

            seen_names = set()
            seen_urls = set()
            exact_skip = {
                "create", "liked pages", "discover", "pages", "groups", "marketplace",
                "feed", "videos", "reels", "gaming", "saved", "memories", "see more",
                "see less", "messages", "notifications", "menu", "your pages", "home",
                "friends", "meta", "privacy", "terms", "create new page", "invites",
                "meta business suite", "ad center", "insights", "create new account",
                "sign up", "log in", "forgotten password?", "create a page",
                "switch now", "switch", "promote", "boost post", "create post",
                "view insights", "edit", "manage", "get started", "see all",
                "professional dashboard", "ads manager", "followers", "following",
                "likes", "more", "about", "photos", "mentions", "reviews",
                "switch into", "edit page", "সুইচ করুন", "এখনই সুইচ করুন", "تبديل الآن",
                "পোস্ট তৈরি করুন", "প্রোমোট করুন", "ইনসাইটস দেখুন", "নতুন পেজ তৈরি করুন",
            }
            bad_hrefs = [
                "/pages/?category=", "/pages/creation", "/pages/discover", "/pages/liked",
                "/pages/invites", "/help/", "/policies/", "/privacy/", "/settings",
                "/friends", "/groups/", "/marketplace", "/watch", "/gaming", "/bookmarks",
                "/notifications", "/messages", "/login", "/r.php", "/reg/", "/recover/",
                "business.facebook.com", "/ad_center", "/adsmanager", "/insights",
                "/professional_dashboard", "/promote", "/ads", "/boost", "/composer",
                "/reel/", "/reels", "/videos", "/photos", "/stories", "/events", "/saved", "/memories",
            ]
            for item in raw_candidates or []:
                try:
                    raw_txt = item.get("text", "")
                    name = raw_txt.splitlines()[0].strip() if raw_txt else ""
                    href = item.get("href", "")
                    low_name = name.lower()
                    low_href = href.lower()
                    if not href or href == "#" or href.startswith("javascript:") or any(b in low_href for b in bad_hrefs):
                        continue
                    full_url = href if href.startswith("http") else (f"https://www.facebook.com{href}" if href.startswith("/") else "")
                    norm_url = full_url.split("?")[0].rstrip("/").lower() if full_url else ""
                    if norm_url in ("https://www.facebook.com", "https://facebook.com", "https://www.facebook.com/pages"):
                        continue
                    if (
                        name
                        and 2 <= len(name) < 60
                        and low_name not in exact_skip
                        and low_name not in seen_names
                        and (not norm_url or norm_url not in seen_urls)
                    ):
                        seen_names.add(low_name)
                        if norm_url:
                            seen_urls.add(norm_url)
                        m_id = re.search(r"[?&]id=(\d{5,})", full_url)
                        pid = m_id.group(1) if m_id else f"p_{int(time.time() * 1000) % 100000}_{len(discovered) + 1}"
                        discovered.append({"page_name": name, "page_id": pid, "page_url": full_url, "owner_id": str(account_id)})
                        profile_manager.add_or_update_page(name, pid, account_id, "Media", page_url=full_url)
                except Exception:
                    continue
        except Exception:
            pass
        return discovered

    async def _switch_via_profile_menu(self, page, target_page_name):
        try:
            await self._dismiss_popups(page)
            opened = False
            for prof_sel in [
                'div[aria-label="Your profile" i][role="button"]',
                'div[aria-label="আপনার প্রোফাইল" i][role="button"]',
                'div[aria-label*="ملفك الشخصي" i][role="button"]',
                'div[aria-label*="Account" i][role="button"]',
                'div[aria-label*="অ্যাকাউন্ট" i][role="button"]',
                'div[aria-label*="الحساب" i][role="button"]',
                'svg[aria-label="Your profile" i]',
            ]:
                pbtn = page.locator(prof_sel).first
                if await pbtn.count() > 0 and await pbtn.is_visible():
                    await pbtn.click()
                    opened = True
                    await asyncio.sleep(1.5)
                    break

            if not opened:
                opened = await page.evaluate(
                    """() => {
                        const banner = document.querySelector('[role="banner"]') || document.body;
                        const btns = Array.from(banner.querySelectorAll('div[role="button"], a[role="button"]'));
                        const w = window.innerWidth;
                        const candidates = [];
                        for (const b of btns) {
                            const r = b.getBoundingClientRect();
                            if (r.top > 75 || r.width < 28 || r.width > 64 || r.height < 28 || r.height > 64) continue;
                            const hasAvatar = b.querySelector('image, img, svg');
                            if (!hasAvatar) continue;
                            if (r.right > w - 110 || r.left < 110) {
                                candidates.push({ b, rightDist: Math.abs(w - r.right), leftDist: r.left, hasImg: !!b.querySelector('image, img') });
                            }
                        }
                        candidates.sort((a, b) => (b.hasImg - a.hasImg) || Math.min(a.rightDist, a.leftDist) - Math.min(b.rightDist, b.leftDist));
                        if (candidates.length > 0) {
                            candidates[0].b.click();
                            return true;
                        }
                        return false;
                    }"""
                )
                if opened:
                    await asyncio.sleep(1.5)

            clicked = await page.evaluate(
                """(targetName) => {
                    const low = targetName.toLowerCase().trim();
                    const scope = document.querySelector('div[role="dialog"], div[role="menu"]') || document;
                    const els = Array.from(scope.querySelectorAll('div[role="menuitem"], div[role="button"], a[role="link"], span'));
                    for (const el of els) {
                        const r = el.getBoundingClientRect();
                        if (r.width === 0 || r.height === 0 || r.height > 85) continue;
                        const t = (el.innerText || '').trim().toLowerCase();
                        if (t === low || t.startsWith(low + '\\n')) {
                            el.click();
                            return true;
                        }
                    }
                    return false;
                }""",
                target_page_name,
            )
            if clicked:
                await asyncio.sleep(3.0)
                return True

            for see_sel in [
                'div[role="button"]:has-text("See all profiles")',
                'span:has-text("See all profiles")',
                'div[role="button"]:has-text("সবগুলো প্রোফাইল দেখুন")',
                'div[role="button"]:has-text("সব প্রোফাইল দেখুন")',
                'div[role="button"]:has-text("عرض كل الملفات الشخصية")',
                'div[role="button"]:has-text("عرض جميع الملفات الشخصية")',
            ]:
                sa = page.locator(see_sel).first
                if await sa.count() > 0 and await sa.is_visible():
                    await sa.click()
                    await asyncio.sleep(1.5)
                    break

            clicked = await page.evaluate(
                """(targetName) => {
                    const low = targetName.toLowerCase().trim();
                    const scope = document.querySelector('div[role="dialog"], div[role="menu"]') || document;
                    const els = Array.from(scope.querySelectorAll('div[role="menuitem"], div[role="button"], a[role="link"], span'));
                    for (const el of els) {
                        const r = el.getBoundingClientRect();
                        if (r.width === 0 || r.height === 0 || r.height > 85) continue;
                        const t = (el.innerText || '').trim().toLowerCase();
                        if (t === low || t.startsWith(low + '\\n')) {
                            el.click();
                            return true;
                        }
                    }
                    return false;
                }""",
                target_page_name,
            )
            if clicked:
                await asyncio.sleep(3.0)
                return True
        except Exception:
            pass
        return False

    async def _switch_to_facebook_page(self, page, target_page_name, page_url="", known_pid="", owner_id=""):
        """পেজে সঠিকভাবে সুইচ করে এবং সুইচ নিশ্চিত হলে (True, resolved_asset_id) রিটার্ন করে"""
        if page.is_closed():
            return False, ""
        try:
            prev_i_user = await self._get_i_user_cookie(page)
            if known_pid and prev_i_user == known_pid:
                self.log_message(f"✅ পেজ '{target_page_name}' ইতিমধ্যেই অ্যাক্টিভ (ID: {known_pid})।", "info")
                return True, known_pid

            self.log_message(f"🔄 পেজে সুইচ করা হচ্ছে: {target_page_name}...", "info")
            await self._dismiss_popups(page)

            if page_url and page_url.startswith("http") and "business.facebook.com" not in page_url.lower():
                await page.goto(page_url, wait_until="domcontentloaded", timeout=35000)
            else:
                await page.goto(
                    "https://www.facebook.com/pages/?category=your_pages",
                    wait_until="domcontentloaded",
                    timeout=35000,
                )
                await asyncio.sleep(2.2)
                await self._dismiss_popups(page)
                clicked = False
                for loc in [
                    page.get_by_role("link", name=target_page_name).first,
                    page.get_by_text(target_page_name, exact=True).first,
                ]:
                    try:
                        if await loc.count() > 0 and await loc.is_visible():
                            await loc.click()
                            clicked = True
                            break
                    except Exception:
                        continue
                if not clicked:
                    menu_ok = await self._switch_via_profile_menu(page, target_page_name)
                    new_i_user = await self._get_i_user_cookie(page)
                    resolved_id = new_i_user or known_pid
                    if menu_ok or (known_pid and new_i_user == known_pid):
                        self.log_message(f"✅ প্রোফাইল মেনু থেকে পেজে সুইচ সম্পন্ন: {target_page_name}", "info")
                        return True, resolved_id
                    if known_pid:
                        self.log_message(f"ℹ️ '{target_page_name}' এর ID ({known_pid}) দিয়ে সরাসরি Meta Suite খোলা হচ্ছে...", "info")
                        return True, known_pid
                    self.log_message(f"❌ '{target_page_name}' পেজে সুইচ করা যায়নি!", "error")
                    return False, ""

            await asyncio.sleep(2.2)
            await self._dismiss_popups(page)

            if "login" in page.url.lower() or "checkpoint" in page.url.lower():
                return False, ""

            switch_selectors = [
                'div[aria-label="Switch Now" i][role="button"]',
                'div[aria-label="Switch" i][role="button"]',
                'div[role="button"]:has-text("Switch Now")',
                'div[role="button"]:has-text("Switch")',
                'div[role="button"]:has-text("Use Page")',
                'div[role="button"]:has-text("تبديل الآن")',
                'div[role="button"]:has-text("تبديل")',
                'div[role="button"]:has-text("সুইচ করুন")',
                'div[role="button"]:has-text("এখনই সুইচ করুন")',
                'div[role="button"]:has-text("स्विच करें")',
            ]
            switched = False
            for sel in switch_selectors:
                btn = page.locator(sel).first
                if await btn.count() > 0 and await btn.is_visible():
                    await btn.click()
                    await asyncio.sleep(2.5)
                    await page.evaluate(
                        """() => {
                            const dlg = document.querySelector('div[role="dialog"]');
                            if (!dlg) return false;
                            const words = ['switch', 'সুইচ', 'تبديل', 'स्विच', 'cambiar', 'mudar'];
                            const btns = Array.from(dlg.querySelectorAll('div[role="button"], button'));
                            for (const b of btns) {
                                const r = b.getBoundingClientRect();
                                if (r.width === 0 || r.height === 0) continue;
                                const t = ((b.innerText || '') + ' ' + (b.getAttribute('aria-label') || '')).toLowerCase();
                                if (words.some(w => t.includes(w))) {
                                    b.click();
                                    return true;
                                }
                            }
                            return false;
                        }"""
                    )
                    await asyncio.sleep(2.5)
                    await self._dismiss_popups(page)
                    switched = True
                    break

            if not switched:
                switched = await self._switch_via_profile_menu(page, target_page_name)

            new_i_user = await self._get_i_user_cookie(page)
            resolved_id = new_i_user or known_pid
            if new_i_user and owner_id and target_page_name and not known_pid:
                profile_manager.add_or_update_page(
                    target_page_name,
                    new_i_user,
                    owner_id,
                    "Media",
                    page_url=page_url or page.url,
                )

            if switched or (known_pid and new_i_user == known_pid) or (new_i_user and new_i_user != prev_i_user):
                self.log_message(f"✅ পেজে সুইচ সম্পন্ন: {target_page_name} (Asset ID: {resolved_id or 'auto'})", "info")
                return True, resolved_id

            if known_pid:
                self.log_message(f"ℹ️ '{target_page_name}' সুইচ বাটন না থাকায় Asset ID ({known_pid}) দিয়ে Meta Suite খোলা হচ্ছে...", "info")
                return True, known_pid

            return False, ""
        except Exception as e:
            self.log_message(f"⚠️ পেজ সুইচ সতর্কতা ({target_page_name}): {e}", "info")
            return False, ""

    async def _open_meta_business_suite_for_page(self, page, page_name, hint_asset_id=""):
        """Meta Business Suite ওপেন করে সঠিক পেজ সিলেক্ট করে asset_id রিটার্ন করে (রিবাস্ট রিট্রাই + স্প্যাশ হ্যান্ডলিং)"""
        if page.is_closed():
            return None
        self.log_message(f"🏢 [{page_name}] Meta Business Suite ওপেন হচ্ছে...", "info")

        active_i_user = await self._get_i_user_cookie(page)
        effective_hint = str(hint_asset_id or active_i_user or "").strip()

        candidate_urls = []
        if effective_hint:
            candidate_urls.append(f"https://business.facebook.com/latest/home?asset_id={effective_hint}")
        candidate_urls.append("https://business.facebook.com/latest/home")

        loaded_suite = False
        for target_home in candidate_urls:
            try:
                await page.goto(target_home, wait_until="domcontentloaded", timeout=45000)
                try:
                    await page.wait_for_selector(
                        '[role="navigation"], [role="main"], [role="combobox"], div[role="button"]',
                        timeout=12000,
                    )
                except Exception:
                    pass
                await asyncio.sleep(3.5)
                await self._dismiss_popups(page)

                cur_low = (page.url or "").lower()
                # Overview বা marketing পেজে রিডাইরেক্ট করলে "Get started" / "Go to Meta Business Suite" ক্লিক
                if "business.facebook.com/overview" in cur_low or "business.facebook.com/business/" in cur_low:
                    for go_sel in [
                        'a:has-text("Go to Meta Business Suite")',
                        'div[role="button"]:has-text("Go to Meta Business Suite")',
                        'a:has-text("Get started")',
                        'div[role="button"]:has-text("Get started")',
                        'a[href*="/latest/home"]',
                    ]:
                        gb = page.locator(go_sel).first
                        if await gb.count() > 0 and await gb.is_visible():
                            await gb.click()
                            await asyncio.sleep(4.0)
                            await self._dismiss_popups(page)
                            break

                cur_low = (page.url or "").lower()
                if "business.facebook.com/latest" in cur_low:
                    loaded_suite = True
                    break
                if "login" in cur_low or "checkpoint" in cur_low:
                    return None
            except Exception:
                continue

        if not loaded_suite:
            cur_low = (page.url or "").lower()
            if "login" in cur_low or "checkpoint" in cur_low:
                return None
            if "business.facebook.com" not in cur_low:
                self.log_message(f"⚠️ [{page_name}] Meta Business Suite লোড হয়নি (URL: {page.url[:65]}), পুনরায় চেষ্টা করা হচ্ছে...", "warning")
                await page.goto("https://business.facebook.com/latest/home", wait_until="domcontentloaded", timeout=45000)
                await asyncio.sleep(4.5)
                await self._dismiss_popups(page)

        if "login" in (page.url or "").lower() or "checkpoint" in (page.url or "").lower():
            return None

        parsed = urllib.parse.urlparse(page.url)
        qs = urllib.parse.parse_qs(parsed.query)
        url_asset_id = qs.get("asset_id", [""])[0]

        # ইতিমধ্যেই i_user বা URL asset_id মিলে গেলে আলাদা ড্রপডাউন খোঁজার দরকার নেই
        page_confirmed = bool(
            (effective_hint and (url_asset_id == effective_hint or active_i_user == effective_hint))
            or (url_asset_id and not effective_hint)
        )

        if not page_confirmed:
            try:
                current_has_page = await page.evaluate(
                    """(targetName) => {
                        const low = targetName.toLowerCase().trim();
                        const w = window.innerWidth;
                        const topSelectors = Array.from(document.querySelectorAll(
                            '[role="combobox"], [aria-haspopup="listbox"], [aria-haspopup="menu"], ' +
                            '[role="navigation"] div[role="button"], [role="navigation"] span, h1, h2'
                        ));
                        return topSelectors.some(el => {
                            const r = el.getBoundingClientRect();
                            if (r.width === 0 || r.height === 0 || r.top > 240) return false;
                            const inSideBar = (r.left < 460) || (r.right > w - 460);
                            return inSideBar && (el.innerText || '').toLowerCase().includes(low);
                        });
                    }""",
                    page_name,
                )
                if current_has_page:
                    page_confirmed = True
                else:
                    opened_dropdown = await page.evaluate(
                        """() => {
                            const els = Array.from(document.querySelectorAll('div[role="button"], button, [role="combobox"]'));
                            const w = window.innerWidth;
                            for (const el of els) {
                                const r = el.getBoundingClientRect();
                                const inSideBar = (r.left < 380) || (r.right > w - 380);
                                if (inSideBar && r.width > 90 && r.height >= 26 && r.top > 40 && r.top < 200) {
                                    const hasArrowOrSwitch = el.querySelector('svg') && ((el.innerText || '').trim().length > 1);
                                    if (hasArrowOrSwitch) {
                                        el.click();
                                        return true;
                                    }
                                }
                            }
                            return false;
                        }"""
                    )
                    if opened_dropdown:
                        await asyncio.sleep(1.5)
                        try:
                            search_inp = page.locator(
                                'div[role="dialog"] input, div[role="listbox"] input, div[role="menu"] input, '
                                'input[type="search"], input[placeholder*="Search" i], input[aria-label*="Search" i]'
                            ).first
                            if await search_inp.count() > 0 and await search_inp.is_visible():
                                await search_inp.fill(page_name)
                                await asyncio.sleep(1.2)
                        except Exception:
                            pass

                        opt_clicked = await page.evaluate(
                            """(targetName) => {
                                const low = targetName.toLowerCase().trim();
                                const items = Array.from(document.querySelectorAll('[role="menuitem"], [role="option"], [role="radio"], [role="menuitemradio"], [role="button"], a, span'));
                                for (const it of items) {
                                    const r = it.getBoundingClientRect();
                                    if (r.width === 0 || r.height === 0 || r.height > 90) continue;
                                    const txt = (it.innerText || '').trim().toLowerCase();
                                    if (txt === low || txt.startsWith(low + '\\n') || txt.includes(low)) {
                                        it.click();
                                        return true;
                                    }
                                }
                                return false;
                            }""",
                            page_name,
                        )
                        if opt_clicked:
                            page_confirmed = True
                            await asyncio.sleep(3.5)
                            await self._dismiss_popups(page)
                            self.log_message(f"📌 Meta Business Suite-এ '{page_name}' অ্যাসেট সিলেক্ট হয়েছে।", "info")
                        else:
                            await page.keyboard.press("Escape")
            except Exception:
                pass

        if not page_confirmed and page_name:
            try:
                body_low = (await page.evaluate("() => (document.body && document.body.innerText || '').slice(0, 2000)") or "").lower()
                title_txt = (await page.title() or "").lower()
                if page_name.lower() in title_txt or page_name.lower() in body_low:
                    page_confirmed = True
            except Exception:
                pass

        parsed = urllib.parse.urlparse(page.url)
        qs = urllib.parse.parse_qs(parsed.query)
        asset_id = qs.get("asset_id", [""])[0] or effective_hint

        if not page_confirmed and "business.facebook.com/latest" in (page.url or "").lower():
            # যেহেতু আগেই পেজে সুইচ করা হয়েছে এবং Meta Business Suite খোলা আছে, তাই ব্লক না করে চালিয়ে যাওয়া
            self.log_message(f"ℹ️ [{page_name}] Meta Business Suite ওপেন হয়েছে (Asset ID: {asset_id or 'active'})।", "info")
            return asset_id

        if not page_confirmed:
            self.log_message(f"⚠️ [{page_name}] Meta Business Suite-এ পেজটি নিশ্চিত করা যায়নি, স্কিপ করা হচ্ছে।", "error")
            self._inc_stat(errors=1)
            return "__PAGE_NOT_SELECTED__"

        return asset_id

    async def _open_composer_page(self, page, composer_type, asset_id, page_name, force_native=False):
        """১ম প্রায়োরিটি: Meta Business Suite Composer (টাইটেল, ডেসক্রিপশন ও লিংকসহ) | ফেইল বা হ্যাং হলে ২য় প্রায়োরিটি: Facebook Native Composer"""
        if composer_type == "reel":
            suite_base = "https://business.facebook.com/latest/reels_composer"
            fb_native_url = "https://www.facebook.com/reels/create/"
            suite_marker = "reels_composer"
            native_marker = "/reels/create"
            home_btn_selectors = [
                'div[role="button"]:has-text("Create reel")',
                'button:has-text("Create reel")',
                'a:has-text("Create reel")',
                'div[role="button"]:has-text("রিল তৈরি করুন")',
                'div[role="button"]:has-text("إنشاء ريلز")',
            ]
        elif composer_type == "story":
            suite_base = "https://business.facebook.com/latest/story_composer"
            fb_native_url = "https://www.facebook.com/stories/create/"
            suite_marker = "story_composer"
            native_marker = "/stories/create"
            home_btn_selectors = [
                'div[role="button"]:has-text("Create story")',
                'button:has-text("Create story")',
                'a:has-text("Create story")',
                'div[role="button"]:has-text("স্টোরি তৈরি করুন")',
                'div[role="button"]:has-text("إنشاء قصة")',
            ]
        else:
            suite_base = "https://business.facebook.com/latest/composer"
            fb_native_url = "https://www.facebook.com/"
            suite_marker = "latest/composer"
            native_marker = "facebook.com"
            home_btn_selectors = [
                'div[role="button"]:has-text("Create post")',
                'button:has-text("Create post")',
                'a:has-text("Create post")',
                'div[role="button"]:has-text("পোস্ট তৈরি করুন")',
                'div[role="button"]:has-text("إنشاء منشور")',
            ]

        async def _is_suite_composer_ready():
            u = (page.url or "").lower()
            if suite_marker not in u:
                return False
            if any(bm in u for bm in ("/settings", "/billing", "/adsmanager", "/business_locations", "/overview")):
                return False
            for btn_t in (
                "Add video", "Add photo/video", "Add media", "Upload video",
                "ভিডিও যোগ করুন", "ছবি/ভিডিও যোগ করুন", "মিডিয়া যোগ করুন",
                "إضافة فيديو", "إضافة صورة"
            ):
                b = page.locator(f'div[role="button"]:has-text("{btn_t}"), button:has-text("{btn_t}")').first
                if await b.count() > 0 and await b.is_visible():
                    return True
            return False

        # ১ম প্রায়োরিটি: সরাসরি Meta Business Suite Composer ওপেন (asset_id সহ এবং ছাড়া)
        if not force_native:
            suite_candidates = [f"{suite_base}?asset_id={asset_id}", suite_base] if asset_id else [suite_base]
            for s_url in suite_candidates:
                try:
                    await page.goto(s_url, wait_until="domcontentloaded", timeout=22000)
                    try:
                        await page.wait_for_selector(
                            'div[role="button"]:has-text("Add video"), '
                            'div[role="button"]:has-text("Add photo/video"), '
                            'div[role="button"]:has-text("Add media"), '
                            'div[role="button"]:has-text("Upload video")',
                            timeout=8000,
                        )
                    except Exception:
                        pass
                    await asyncio.sleep(2.0)
                    await self._dismiss_popups(page)

                    cur_u = (page.url or "").lower()
                    if any(bm in cur_u for bm in ("/settings", "/billing", "/adsmanager", "/business_locations")):
                        self.log_message(f"⚠️ [{page_name}] BM পেজে রিডাইরেক্ট হয়েছে — সরাসরি Native Composer-এ যাচ্ছে...", "warning")
                        break

                    if await _is_suite_composer_ready():
                        self.log_message(f"🏢 [{page_name}] Meta Business Suite {composer_type.title()} Composer ওপেন হয়েছে।", "info")
                        return True

                    # যদি overview বা home-এ রিডাইরেক্ট করে তবে Create বাটনে ক্লিক করে Composer খোলার চেষ্টা
                    if "business.facebook.com/overview" in cur_u:
                        for go_sel in ['a:has-text("Go to Meta Business Suite")', 'a[href*="/latest/home"]']:
                            gb = page.locator(go_sel).first
                            if await gb.count() > 0 and await gb.is_visible():
                                await gb.click(timeout=5000)
                                await asyncio.sleep(3.0)
                                break

                    if "business.facebook.com/latest" in (page.url or "").lower():
                        for h_sel in home_btn_selectors:
                            hb = page.locator(h_sel).first
                            if await hb.count() > 0 and await hb.is_visible():
                                await hb.click(timeout=5000)
                                await asyncio.sleep(3.0)
                                await self._dismiss_popups(page)
                                if await _is_suite_composer_ready():
                                    self.log_message(f"🏢 [{page_name}] Meta Business Suite {composer_type.title()} Composer ওপেন হয়েছে।", "info")
                                    return True
                                break
                except Exception:
                    continue

        # ২য় প্রায়োরিটি (ফলব্যাক): Meta Business Suite কাজ না করলে সরাসরি Facebook Native Composer
        self.log_message(
            f"🔄 [{page_name}] Meta Business Suite ওপেন হয়নি/হ্যাং হয়েছে — সরাসরি Facebook Native {composer_type.title()}-এ যাচ্ছে...",
            "warning",
        )
        try:
            await page.goto(fb_native_url, wait_until="domcontentloaded", timeout=30000)
            try:
                await page.wait_for_selector('input[type="file"], div[role="button"], button', timeout=8000)
            except Exception:
                pass
            await asyncio.sleep(2.5)
            await self._dismiss_popups(page)

            if composer_type == "post":
                for pv_sel in [
                    'div[role="button"]:has-text("Photo/video")',
                    'span:has-text("Photo/video")',
                    'div[role="button"]:has-text("ফটো/ভিডিও")',
                    'div[role="button"]:has-text("صورة/فيديو")',
                ]:
                    pvb = page.locator(pv_sel).first
                    if await pvb.count() > 0 and await pvb.is_visible():
                        await pvb.click(timeout=5000)
                        await asyncio.sleep(2.0)
                        await self._dismiss_popups(page)
                        break

            return await page.locator('input[type="file"]').count() > 0 or native_marker in (page.url or "").lower()
        except Exception as fb_err:
            self.log_message(f"❌ [{page_name}] Facebook Native Composer ত্রুটি: {fb_err}", "error")
            return False

    async def _type_into_textbox(self, page, text):
        if not text:
            return
        lines = str(text).splitlines()
        for idx, line in enumerate(lines):
            if not self.is_tracking or page.is_closed():
                break
            if line:
                try:
                    await page.keyboard.insert_text(line)
                except Exception:
                    for ch in line:
                        if not self.is_tracking or page.is_closed():
                            break
                        await page.keyboard.type(ch)
                        await asyncio.sleep(0.015)
            if idx < len(lines) - 1:
                await page.keyboard.press("Shift+Enter")
                await asyncio.sleep(0.08)

    async def _try_fill_caption(self, page, page_name, caption_text):
        if not caption_text:
            return True
        await self._dismiss_popups(page)
        filled_caption = False
        first_chunk = next((ln.strip() for ln in caption_text.splitlines() if ln.strip()), "")[:24].lower()

        for tb_sel in [
            'div[aria-label*="Describe your reel" i][contenteditable="true"]',
            'div[aria-label*="What\'s on your mind" i][contenteditable="true"]',
            'div[aria-label*="Create a public post" i][contenteditable="true"]',
            'div[aria-label*="Write something" i][contenteditable="true"]',
            'div[aria-label*="আপনার মনে" i][contenteditable="true"]',
            'div[aria-label*="بم تفكر" i][contenteditable="true"]',
            'div[aria-label*="Add text" i][contenteditable="true"]',
            'div[aria-label*="Text" i][contenteditable="true"]',
            'div[role="dialog"] div[role="textbox"][contenteditable="true"]',
            'div[role="dialog"] div[contenteditable="true"]',
            'div[role="main"] div[role="textbox"][contenteditable="true"]',
            'div[role="textbox"][contenteditable="true"]',
            'div[role="main"] textarea',
            'textarea',
        ]:
            try:
                tbs = page.locator(tb_sel)
                for i in range(await tbs.count()):
                    tb = tbs.nth(i)
                    if await tb.is_visible():
                        role_check = await tb.evaluate(
                            """(el) => !el.closest('[role="search"], [role="banner"], [role="navigation"]')"""
                        )
                        if not role_check:
                            continue
                        aria = (await tb.get_attribute("aria-label") or "").lower()
                        if any(sk in aria for sk in ("search", "খুঁজুন", "بحث", "comment", "কমেন্ট", "تعليق")):
                            continue
                        box = await tb.bounding_box()
                        if box and box["width"] > 100 and box["height"] > 20:
                            await tb.scroll_into_view_if_needed()
                            await tb.click(force=True)
                            await asyncio.sleep(0.35)
                            is_ta = await tb.evaluate("e => e.tagName.toLowerCase() === 'textarea'")
                            existing = (await tb.input_value() if is_ta else await tb.inner_text()) or ""
                            if first_chunk and first_chunk in existing.lower():
                                filled_caption = True
                                break
                            await self._type_into_textbox(page, caption_text)
                            await asyncio.sleep(0.4)
                            after_txt = (await tb.input_value() if is_ta else await tb.inner_text()) or ""
                            if not first_chunk or first_chunk in after_txt.lower() or len(after_txt.strip()) >= min(5, len(caption_text.strip())):
                                self.log_message(f"✍️ [{page_name}] ভিডিও ডেসক্রিপশন ও লিংক যুক্ত করা হয়েছে।", "info")
                                filled_caption = True
                                break
                if filled_caption:
                    break
            except Exception:
                continue

        try:
            first_line = next((ln.strip() for ln in caption_text.splitlines() if ln.strip()), "")[:90]
            if first_line:
                for title_sel in [
                    'input[placeholder*="video title" i]',
                    'input[aria-label*="video title" i]',
                    'input[placeholder*="Title" i]',
                    'input[aria-label*="Title" i]',
                ]:
                    ti = page.locator(title_sel).first
                    if await ti.count() > 0 and await ti.is_visible():
                        cur_v = (await ti.input_value() or "").strip()
                        if not cur_v:
                            await ti.fill(first_line)
                            self.log_message(f"🏷️ [{page_name}] ভিডিও টাইটেল যুক্ত হয়েছে।", "info")
                        break
        except Exception:
            pass

        return filled_caption

    async def _has_visible_caption_box(self, page):
        try:
            return await page.evaluate(
                """() => {
                    const tbs = Array.from(document.querySelectorAll('div[role="textbox"][contenteditable="true"], textarea'));
                    return tbs.some(el => {
                        if (el.closest('[role="search"], [role="banner"]')) return false;
                        const r = el.getBoundingClientRect();
                        return r.width > 120 && r.height > 24;
                    });
                }"""
            )
        except Exception:
            return False

    async def _inspect_upload_state(self, page):
        """আপলোডের শতকরা হার (0-100%) এবং সম্পন্ন হওয়ার স্ট্যাটাস DOM থেকে বের করে"""
        try:
            return await page.evaluate(
                r"""() => {
                    let pct = null;
                    let completed = false;
                    const pbars = Array.from(document.querySelectorAll('[role="progressbar"]'));
                    for (const pb of pbars) {
                        const r = pb.getBoundingClientRect();
                        if (r.width === 0 || r.height === 0) continue;
                        const now = pb.getAttribute('aria-valuenow');
                        const max = pb.getAttribute('aria-valuemax') || '100';
                        if (now !== null && !isNaN(Number(now))) {
                            const maxNum = Number(max) || 100;
                            const calc = Math.min(100, Math.max(0, Math.round((Number(now) / maxNum) * 100)));
                            if (pct === null || calc > pct) pct = calc;
                            if (calc >= 100) completed = true;
                        }
                    }

                    const bodyText = (document.body && document.body.innerText) ? document.body.innerText : '';
                    const pctMatches = bodyText.match(/\b(\d{1,3})\s*%/g) || [];
                    for (const m of pctMatches) {
                        const n = parseInt(m, 10);
                        if (!isNaN(n) && n >= 0 && n <= 100) {
                            if (pct === null || n > pct) pct = n;
                            if (n === 100) completed = true;
                        }
                    }

                    const low = bodyText.toLowerCase();
                    if (
                        low.includes('upload complete') ||
                        low.includes('100% uploaded') ||
                        low.includes('আপলোড সম্পন্ন') ||
                        low.includes('اكتمل التحميل') ||
                        low.includes('copyright check complete')
                    ) {
                        pct = 100;
                        completed = true;
                    }
                    const isUploading =
                        low.includes('uploading') ||
                        low.includes('আপলোড হচ্ছে') ||
                        low.includes('جاري التحميل') ||
                        (pct !== null && pct < 100);

                    return { pct, completed, isUploading };
                }"""
            )
        except Exception:
            return {"pct": None, "completed": False, "isUploading": False}

    async def _attach_media_to_composer(self, page, media_path, kind="video"):
        """Meta Suite-এর Composer / Reels / Story-তে নিরাপদে Add Video / FileChooser বা সঠিক input[type=file] দিয়ে মিডিয়া যুক্ত করে"""
        if kind == "video":
            add_selectors = [
                'div[role="button"]:has-text("Add video")',
                'button:has-text("Add video")',
                'div[role="button"]:has-text("Add media")',
                'div[role="button"]:has-text("Upload video")',
                'div[role="button"]:has-text("ভিডিও যোগ করুন")',
                'div[role="button"]:has-text("ভিডিও আপলোড")',
                'div[role="button"]:has-text("إضافة فيديو")',
            ]
            menu_desk_selectors = [
                '[role="menuitem"]:has-text("Upload from desktop")',
                'div[role="button"]:has-text("Upload from desktop")',
                '[role="menuitem"]:has-text("কম্পিউটার থেকে আপলোড")',
                '[role="menuitem"]:has-text("تحميل من سطح المكتب")',
                'div[role="menu"] [role="menuitem"]',
            ]
        else:
            add_selectors = [
                'div[role="button"]:has-text("Add photo/video")',
                'button:has-text("Add photo/video")',
                'div[role="button"]:has-text("Add media")',
                'button:has-text("Add media")',
                'div[role="button"]:has-text("ছবি/ভিডিও যোগ করুন")',
                'div[role="button"]:has-text("মিডিয়া যোগ করুন")',
                'div[role="button"]:has-text("إضافة صورة")',
            ]
            menu_desk_selectors = [
                '[role="menuitem"]:has-text("Upload from desktop")',
                'div[role="menu"] [role="menuitem"]',
            ]

        async def _find_matching_file_input():
            file_inputs = page.locator('input[type="file"]')
            cnt = await file_inputs.count()
            if cnt == 0:
                return None
            if kind == "video":
                for idx in range(cnt):
                    acc_attr = (await file_inputs.nth(idx).get_attribute("accept") or "").lower()
                    if "video" in acc_attr or "mp4" in acc_attr:
                        return file_inputs.nth(idx)
                return None
            for idx in range(cnt):
                acc_attr = (await file_inputs.nth(idx).get_attribute("accept") or "").lower()
                if "video" in acc_attr or "image" in acc_attr or not acc_attr:
                    return file_inputs.nth(idx)
            return file_inputs.first

        # ১. প্রথমে "Add video" / "Add photo/video" বাটনে ক্লিক করে FileChooser বা ড্রপডাউন মেনু ব্যবহার (সবচেয়ে নির্ভুল)
        for add_sel in add_selectors:
            ab = page.locator(add_sel).first
            if await ab.count() == 0 or not await ab.is_visible():
                continue
            try:
                async with page.expect_file_chooser(timeout=4000) as fc_info:
                    await ab.click()
                fc = await fc_info.value
                await fc.set_files(media_path)
                return True
            except Exception:
                await asyncio.sleep(1.0)
                for d_sel in menu_desk_selectors:
                    db = page.locator(d_sel).first
                    if await db.count() > 0 and await db.is_visible():
                        try:
                            async with page.expect_file_chooser(timeout=5000) as fc_info2:
                                await db.click()
                            fc2 = await fc_info2.value
                            await fc2.set_files(media_path)
                            return True
                        except Exception:
                            pass

                new_inp = await _find_matching_file_input()
                if new_inp is not None:
                    await new_inp.set_input_files(media_path)
                    return True

        # ২. সরাসরি video-acceptিং file input থাকলে ব্যবহার
        direct_inp = await _find_matching_file_input()
        if direct_inp is not None:
            try:
                await direct_inp.set_input_files(media_path)
                return True
            except Exception:
                pass

        # ৩. শেষ ফলব্যাক: যেকোনো input[type="file"]
        fallback_inputs = page.locator('input[type="file"]')
        if await fallback_inputs.count() > 0:
            await fallback_inputs.last.set_input_files(media_path)
            return True
        return False

    async def _find_and_click_composer_cta(self, page, mode="publish", click_now=False):
        try:
            return await page.evaluate(
                r"""({ mode, clickNow }) => {
                    const forbidden = [
                        'schedule', 'save draft', 'draft', 'back', 'previous', 'cancel', 'discard',
                        'শিডিউল', 'খসড়া', 'ড্রাফট', 'পেছনে', 'বাতিল',
                        'جدولة', 'مسودة', 'السابق', 'رجوع', 'إلغاء'
                    ];

                    const nextWords = new Set([
                        'next', 'পরবর্তী', 'এগিয়ে যান', 'التالي', 'अगला', 'आगे',
                        'siguiente', 'avançar', 'próximo', 'suivant', 'berikutnya', 'selanjutnya'
                    ]);

                    const pubWords = new Set([
                        'publish', 'publish now', 'share', 'share reel', 'share now',
                        'share story', 'share to story', 'publish story', 'post',
                        'প্রকাশ করুন', 'পাবলিশ', 'পাবলিশ করুন', 'শেয়ার', 'শেয়ার', 'শেয়ার করুন',
                        'শেয়ার করুন', 'এখনই শেয়ার করুন', 'স্টোরি শেয়ার', 'স্টোরি শেয়ার করুন',
                        'স্টোরিতে শেয়ার করুন', 'স্টোরিতে শেয়ার করুন', 'পোস্ট করুন',
                        'نشر', 'نشر الآن', 'مشاركة', 'مشاركة الآن', 'مشاركة القصة', 'مشاركة في القصة', 'مشاركة الريلز'
                    ]);

                    const targetWords = (mode === 'next') ? nextWords : pubWords;
                    const candidates = Array.from(document.querySelectorAll('div[role="button"], button'));

                    const isEnabled = (el) => {
                        if (el.getAttribute('aria-disabled') === 'true') return false;
                        if (el.disabled || el.getAttribute('disabled') !== null) return false;
                        const st = getComputedStyle(el);
                        if (parseFloat(st.opacity || '1') < 0.55) return false;
                        return true;
                    };

                    const isPrimaryBlue = (el) => {
                        const st = getComputedStyle(el);
                        const bg = st.backgroundColor || '';
                        const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
                        if (!m) return false;
                        const r = Number(m[1]), g = Number(m[2]), b = Number(m[3]);
                        const a = m[4] !== undefined ? Number(m[4]) : 1;
                        return a >= 0.8 && b >= 170 && b > r + 45;
                    };

                    const isNextLike = (txt, lbl) => {
                        if (nextWords.has(txt) || nextWords.has(lbl)) return true;
                        for (const nw of nextWords) {
                            if (txt === nw || txt.startsWith(nw + ' ')) return true;
                        }
                        return false;
                    };

                    for (const el of candidates) {
                        const r = el.getBoundingClientRect();
                        if (r.width < 42 || r.height < 26 || r.height > 70) continue;
                        if (el.closest('[role="banner"], [role="navigation"]')) continue;
                        const txt = (el.innerText || '').trim().toLowerCase().replace(/\s+/g, ' ');
                        const lbl = (el.getAttribute('aria-label') || '').trim().toLowerCase().replace(/\s+/g, ' ');
                        if (forbidden.some(f => txt === f || lbl === f || txt.includes(f))) continue;

                        if (targetWords.has(txt) || targetWords.has(lbl)) {
                            if (isEnabled(el)) {
                                if (clickNow) {
                                    el.scrollIntoView({ block: 'center' });
                                    el.click();
                                }
                                return true;
                            }
                        }
                    }

                    const winH = window.innerHeight;
                    const footerBlueBtns = [];
                    for (const el of candidates) {
                        const r = el.getBoundingClientRect();
                        if (r.top < winH * 0.55 || r.width < 58 || r.height < 28 || r.height > 62) continue;
                        if (el.closest('[role="navigation"], [role="menu"], [role="listbox"]')) continue;
                        const txt = (el.innerText || '').trim().toLowerCase().replace(/\s+/g, ' ');
                        const lbl = (el.getAttribute('aria-label') || '').trim().toLowerCase().replace(/\s+/g, ' ');
                        if (forbidden.some(f => txt.includes(f) || lbl.includes(f))) continue;
                        if (mode !== 'next' && isNextLike(txt, lbl)) continue;
                        if (!isEnabled(el) || !isPrimaryBlue(el)) continue;
                        footerBlueBtns.push({ el, right: r.right, top: r.top });
                    }

                    if (footerBlueBtns.length > 0) {
                        footerBlueBtns.sort((a, b) => b.top - a.top || b.right - a.right);
                        const target = footerBlueBtns[0].el;
                        if (clickNow) {
                            target.scrollIntoView({ block: 'center' });
                            target.click();
                        }
                        return true;
                    }
                    return false;
                }""",
                {"mode": mode, "clickNow": click_now},
            )
        except Exception:
            return False

    async def _check_composer_alert_error(self, page):
        try:
            alerts = page.locator('div[role="alert"], div[role="alertdialog"]')
            for i in range(min(await alerts.count(), 4)):
                al = alerts.nth(i)
                if await al.is_visible():
                    txt = (await al.inner_text() or "").strip()
                    low = txt.lower()
                    if any(w in low for w in ("error", "failed", "unable", "couldn't", "could not", "wrong", "invalid", "ব্যর্থ", "সমস্যা")):
                        return txt[:120]
        except Exception:
            pass
        return ""

    async def _confirm_and_verify_publish(self, page, initial_url, page_name, item_label, delay_min, delay_max):
        """Publish/Share ক্লিকের পর কনফার্মেশন মডাল হ্যান্ডেল ও আসলেই পাবলিশ হয়েছে কিনা যাচাই করে"""
        for _ in range(12):
            if not self.is_tracking or page.is_closed():
                return False

            err_msg = await self._check_composer_alert_error(page)
            if err_msg:
                self.log_message(f"❌ [{page_name}] {item_label} Publish ত্রুটি: {err_msg}", "error")
                return False

            try:
                conf_clicked = await page.evaluate(
                    """() => {
                        const dlgs = Array.from(document.querySelectorAll('div[role="dialog"], div[aria-modal="true"]'));
                        const words = ['publish', 'share', 'post', 'continue', 'প্রকাশ', 'শেয়ার', 'نشر', 'مشاركة'];
                        for (const d of dlgs) {
                            const r = d.getBoundingClientRect();
                            if (r.width < 180 || r.height < 100) continue;
                            if (d.querySelector('input[type="file"], textarea')) continue;
                            const btns = Array.from(d.querySelectorAll('div[role="button"], button'));
                            for (const b of btns) {
                                const br = b.getBoundingClientRect();
                                if (br.width < 40 || br.height < 24) continue;
                                const t = (b.innerText || '').trim().toLowerCase();
                                if (words.some(w => t === w || t.includes(w + ' now'))) {
                                    b.click();
                                    return true;
                                }
                            }
                        }
                        return false;
                    }"""
                )
                if conf_clicked:
                    await asyncio.sleep(2.5)
                    continue
            except Exception:
                pass

            cur_url = (page.url or "").lower()
            init_low = (initial_url or "").lower()
            if cur_url != init_low and "composer" not in cur_url and "story_composer" not in cur_url:
                return True

            try:
                done_toast = await page.evaluate(
                    """() => {
                        const txt = (document.body.innerText || '').toLowerCase();
                        return (
                            txt.includes('your post has been published') ||
                            txt.includes('your reel has been shared') ||
                            txt.includes('your story was shared') ||
                            txt.includes('post published') ||
                            txt.includes('published to') ||
                            txt.includes('প্রকাশিত হয়েছে') ||
                            txt.includes('শেয়ার করা হয়েছে') ||
                            txt.includes('تم النشر')
                        );
                    }"""
                )
                if done_toast:
                    return True
            except Exception:
                pass

            await self._interruptible_sleep(1.8)

        await self._interruptible_sleep(random.uniform(delay_min, delay_max))
        err_msg = await self._check_composer_alert_error(page)
        if err_msg:
            self.log_message(f"❌ [{page_name}] {item_label} Publish ত্রুটি: {err_msg}", "error")
            return False
        return True

    async def _upload_video_to_meta_suite(
        self, page, asset_id, page_name, video_path, caption_text, post_format, delay_min, delay_max, force_native=False
    ):
        """Meta Business Suite-এ ভিডিও (Post বা Reel) ১০০% প্রোগ্রেস সহ আপলোড ও Publish করে; ফেইল হলে Native-এ রিট্রাই করে"""
        if not self.is_tracking or page.is_closed():
            return False
        fname = os.path.basename(video_path)
        is_reel = "reel" in post_format.lower()
        self.log_message(f"📤 [{page_name}] {'Reel' if is_reel else 'Post Video'} আপলোড শুরু: {fname}", "info")

        composer_ready = await self._open_composer_page(
            page, "reel" if is_reel else "post", asset_id, page_name, force_native=force_native
        )
        if not composer_ready:
            self.log_message(f"❌ [{page_name}] Composer ওপেন করা যায়নি ({fname})!", "error")
            self._inc_stat(errors=1)
            return False

        uploaded = await self._attach_media_to_composer(page, video_path, kind="video")
        if not uploaded:
            if not force_native and "business.facebook.com" in (page.url or "").lower():
                self.log_message(f"🔄 [{page_name}] Meta Suite-এ ফাইল অ্যাটাচ হয়নি, Facebook Native দিয়ে চেষ্টা হচ্ছে...", "warning")
                return await self._upload_video_to_meta_suite(
                    page, asset_id, page_name, video_path, caption_text, post_format, delay_min, delay_max, force_native=True
                )
            self.log_message(f"❌ [{page_name}] ভিডিও আপলোড ইনপুট পাওয়া যায়নি ({fname})!", "error")
            self._inc_stat(errors=1)
            return False

        self.log_message(f"⏳ [{page_name}] ভিডিও আপলোড হচ্ছে (0% -> 100%) — {fname}", "info")
        await asyncio.sleep(2.5)
        await self._dismiss_popups(page)
        caption_placed = await self._try_fill_caption(page, page_name, caption_text)

        last_logged_pct = -1
        logged_100 = False
        ready_to_publish = False

        for sec in range(150):  # সর্বোচ্চ ~300 সেকেন্ড অপেক্ষা
            if not self.is_tracking or page.is_closed():
                return False
            await self._wait_if_paused()
            if sec % 2 == 0:
                await self._dismiss_popups(page)

            err_now = await self._check_composer_alert_error(page)
            if err_now:
                self.log_message(f"❌ [{page_name}] আপলোডের সময় ত্রুটি: {err_now}", "error")
                self._inc_stat(errors=1)
                return False

            up_state = await self._inspect_upload_state(page)
            pct = up_state.get("pct")
            if isinstance(pct, int):
                if pct >= 100 and not logged_100:
                    self.log_message(f"📊 [{page_name}] ভিডিও আপলোড সম্পন্ন: 100% ({fname})", "info")
                    logged_100 = True
                    last_logged_pct = 100
                elif pct < 100 and (last_logged_pct < 0 or pct - last_logged_pct >= 20):
                    self.log_message(f"📊 [{page_name}] ভিডিও আপলোড প্রোগ্রেস: {pct}% ({fname})", "info")
                    last_logged_pct = pct

            if not caption_placed and caption_text:
                caption_placed = await self._try_fill_caption(page, page_name, caption_text)

            can_advance = not up_state.get("isUploading") or up_state.get("completed")
            if (is_reel or not await self._has_visible_caption_box(page)) and can_advance:
                next_clicked = await self._find_and_click_composer_cta(page, mode="next", click_now=True)
                if next_clicked:
                    await asyncio.sleep(2.2)
                    await self._dismiss_popups(page)
                    if not caption_placed and caption_text:
                        caption_placed = await self._try_fill_caption(page, page_name, caption_text)

            pub_ready = await self._find_and_click_composer_cta(page, mode="publish", click_now=False)
            if pub_ready and (not up_state.get("isUploading") or up_state.get("completed")):
                if caption_text and not caption_placed:
                    caption_placed = await self._try_fill_caption(page, page_name, caption_text)
                if not logged_100:
                    self.log_message(f"📊 [{page_name}] ভিডিও আপলোড সম্পন্ন: 100% ({fname})", "info")
                    logged_100 = True
                ready_to_publish = True
                break

            # Meta Business Suite-এ ১৪ সেকেন্ডেও আপলোড শুরু না হলে সাথে সাথে Facebook Native-এ রিট্রাই
            if (
                not force_native
                and sec == 7
                and "business.facebook.com" in (page.url or "").lower()
                and pct is None
                and not up_state.get("isUploading")
                and not up_state.get("completed")
                and not pub_ready
            ):
                self.log_message(f"🔄 [{page_name}] Meta Suite-এ আপলোড আটকে আছে, Facebook Native দিয়ে আপলোড করা হচ্ছে...", "warning")
                return await self._upload_video_to_meta_suite(
                    page, asset_id, page_name, video_path, caption_text, post_format, delay_min, delay_max, force_native=True
                )

            await self._interruptible_sleep(2.0)

        if not ready_to_publish:
            self.log_message(f"⚠️ [{page_name}] Publish বাটন সক্রিয় হতে দেরি হচ্ছে, তবু Publish চেষ্টা করা হচ্ছে...", "warning")

        await self._dismiss_popups(page)
        if caption_text and not caption_placed:
            caption_placed = await self._try_fill_caption(page, page_name, caption_text)
            await asyncio.sleep(0.6)

        init_url = page.url or ""
        published = await self._find_and_click_composer_cta(page, mode="publish", click_now=True)
        if not published:
            await self._find_and_click_composer_cta(page, mode="next", click_now=True)
            await asyncio.sleep(2.5)
            await self._dismiss_popups(page)
            if caption_text and not caption_placed:
                await self._try_fill_caption(page, page_name, caption_text)
                await asyncio.sleep(0.5)
            published = await self._find_and_click_composer_cta(page, mode="publish", click_now=True)

        if published:
            verified = await self._confirm_and_verify_publish(page, init_url, page_name, "ভিডিও", delay_min, delay_max)
            if verified:
                self._inc_stat(success=1)
                self.log_message(f"✅ [{page_name}] ভিডিও ১০০% সফলভাবে Publish হয়েছে: {fname}", "success")
                return True
            self._inc_stat(errors=1)
            return False

        self.log_message(f"❌ [{page_name}] ভিডিও Publish বাটনে ক্লিক করা যায়নি: {fname}", "error")
        self._inc_stat(errors=1)
        return False

    async def _upload_story_to_meta_suite(
        self, page, asset_id, page_name, media_path, story_title, story_link, delay_min, delay_max, force_native=False
    ):
        """Meta Business Suite-এ স্টোরি (ভিডিও/ছবি + টেক্সট/টাইটেল + লিংক) আপলোড ও Share করে; ফেইল হলে Native-এ রিট্রাই করে"""
        if not self.is_tracking or page.is_closed():
            return False
        fname = os.path.basename(media_path)
        self.log_message(f"📖 [{page_name}] স্টোরি আপলোড শুরু: {fname}", "info")

        composer_ready = await self._open_composer_page(page, "story", asset_id, page_name, force_native=force_native)
        if not composer_ready:
            self.log_message(f"❌ [{page_name}] স্টোরি Composer ওপেন করা যায়নি ({fname})!", "error")
            self._inc_stat(errors=1)
            return False

        uploaded = await self._attach_media_to_composer(page, media_path, kind="story")
        if not uploaded:
            if not force_native and "business.facebook.com" in (page.url or "").lower():
                self.log_message(f"🔄 [{page_name}] Meta Suite-এ স্টোরি অ্যাটাচ হয়নি, Facebook Native দিয়ে চেষ্টা হচ্ছে...", "warning")
                return await self._upload_story_to_meta_suite(
                    page, asset_id, page_name, media_path, story_title, story_link, delay_min, delay_max, force_native=True
                )
            self.log_message(f"❌ [{page_name}] স্টোরি ফাইল ইনপুট পাওয়া যায়নি ({fname})!", "error")
            self._inc_stat(errors=1)
            return False

        last_pct = -1
        logged_100 = False
        for sec in range(90):
            if not self.is_tracking or page.is_closed():
                return False
            await self._wait_if_paused()
            if sec % 2 == 0:
                await self._dismiss_popups(page)
            up_state = await self._inspect_upload_state(page)
            pct = up_state.get("pct")
            if isinstance(pct, int):
                if pct >= 100 and not logged_100:
                    self.log_message(f"📊 [{page_name}] স্টোরি মিডিয়া আপলোড: 100% ({fname})", "info")
                    logged_100 = True
                    last_pct = 100
                elif pct < 100 and (last_pct < 0 or pct - last_pct >= 25):
                    self.log_message(f"📊 [{page_name}] স্টোরি আপলোড প্রোগ্রেস: {pct}% ({fname})", "info")
                    last_pct = pct

            can_share = await self._find_and_click_composer_cta(page, mode="publish", click_now=False)
            if can_share and not up_state.get("isUploading"):
                if not logged_100:
                    self.log_message(f"📊 [{page_name}] স্টোরি মিডিয়া আপলোড: 100% ({fname})", "info")
                    logged_100 = True
                break

            if (
                not force_native
                and sec == 10
                and "business.facebook.com" in (page.url or "").lower()
                and pct is None
                and not up_state.get("isUploading")
                and not up_state.get("completed")
                and not can_share
            ):
                self.log_message(f"🔄 [{page_name}] Meta Suite স্টোরি আটকে আছে, Facebook Native দিয়ে শেয়ার করা হচ্ছে...", "warning")
                return await self._upload_story_to_meta_suite(
                    page, asset_id, page_name, media_path, story_title, story_link, delay_min, delay_max, force_native=True
                )

            await self._interruptible_sleep(1.5)

        await self._dismiss_popups(page)

        if story_link:
            link_added = False
            try:
                url_inp = page.locator(
                    'input[type="url"], input[placeholder*="http" i], input[aria-label*="link" i], input[aria-label*="url" i]'
                ).first
                if await url_inp.count() > 0 and await url_inp.is_visible():
                    await url_inp.fill(story_link)
                    link_added = True
                    self.log_message(f"🔗 [{page_name}] স্টোরিতে লিংক যুক্ত হয়েছে: {story_link}", "info")
                else:
                    for lnk_btn_sel in [
                        'div[role="button"]:has-text("Add link")',
                        'button:has-text("Add link")',
                        'div[role="button"]:has-text("Swipe up link")',
                        'div[role="button"]:has-text("See more link")',
                        'div[role="button"]:has-text("Link")',
                        'div[role="button"]:has-text("লিংক যোগ করুন")',
                        'div[role="button"]:has-text("লিংক")',
                        'div[role="button"]:has-text("إضافة رابط")',
                    ]:
                        lb = page.locator(lnk_btn_sel).first
                        if await lb.count() > 0 and await lb.is_visible():
                            await lb.click()
                            await asyncio.sleep(1.2)
                            url_inp = page.locator(
                                'div[role="dialog"] input[type="url"], div[role="dialog"] input[type="text"], '
                                'input[type="url"], input[placeholder*="http" i], input[aria-label*="link" i], input[aria-label*="url" i]'
                            ).first
                            if await url_inp.count() > 0 and await url_inp.is_visible():
                                await url_inp.fill(story_link)
                                await asyncio.sleep(0.5)
                                apply_b = page.locator(
                                    'div[role="button"]:has-text("Apply"), button:has-text("Apply"), '
                                    'div[role="button"]:has-text("Save"), div[role="button"]:has-text("Add"), '
                                    'div[role="button"]:has-text("প্রয়োগ"), div[role="button"]:has-text("সেভ")'
                                ).first
                                if await apply_b.count() > 0 and await apply_b.is_visible():
                                    await apply_b.click()
                                    await asyncio.sleep(1.0)
                                link_added = True
                                self.log_message(f"🔗 [{page_name}] স্টোরিতে লিংক যুক্ত হয়েছে: {story_link}", "info")
                                break
            except Exception:
                pass
            if not link_added and not story_title:
                story_title = story_link

        if story_title or story_link:
            if story_title and story_link and story_link not in story_title:
                text_to_write = f"{story_title}\n{story_link}"
            else:
                text_to_write = story_title or story_link
            try:
                for txt_btn_sel in [
                    'div[role="button"]:has-text("Add text")',
                    'button:has-text("Add text")',
                    'div[aria-label="Add text" i][role="button"]',
                    'span:has-text("Add text")',
                    'div[role="button"]:has-text("টেক্সট যোগ করুন")',
                    'div[role="button"]:has-text("إضافة نص")',
                ]:
                    tb_btn = page.locator(txt_btn_sel).first
                    if await tb_btn.count() > 0 and await tb_btn.is_visible():
                        await tb_btn.click(force=True)
                        await asyncio.sleep(1.2)
                        break

                placed_story_txt = False
                for stb_sel in [
                    'textarea[placeholder*="Start typing" i]',
                    'div[aria-label*="Start typing" i][contenteditable="true"]',
                    'div[role="main"] textarea',
                    'textarea',
                    'div[role="main"] div[role="textbox"][contenteditable="true"]',
                    'div[role="textbox"][contenteditable="true"]',
                    'div[contenteditable="true"]',
                ]:
                    tbs = page.locator(stb_sel)
                    for i in range(await tbs.count()):
                        tb = tbs.nth(i)
                        if await tb.is_visible():
                            ok_loc = await tb.evaluate(
                                """(el) => !el.closest('[role="search"], [role="banner"], [role="navigation"]')"""
                            )
                            if not ok_loc:
                                continue
                            box = await tb.bounding_box()
                            if box and box["width"] > 40 and box["height"] > 16:
                                await tb.click(force=True)
                                await asyncio.sleep(0.4)
                                await self._type_into_textbox(page, text_to_write)
                                await asyncio.sleep(0.8)
                                placed_story_txt = True
                                self.log_message(f"✍️ [{page_name}] স্টোরি টেক্সট ও লিংক বসানো হয়েছে।", "info")
                                break
                    if placed_story_txt:
                        break
            except Exception:
                pass

        init_url = page.url or ""
        shared = False
        for sec in range(45):
            if not self.is_tracking or page.is_closed():
                return False
            await self._wait_if_paused()
            if sec % 2 == 0:
                await self._dismiss_popups(page)
            if await self._find_and_click_composer_cta(page, mode="publish", click_now=True):
                shared = True
                break
            await self._interruptible_sleep(2.0)

        if shared:
            verified = await self._confirm_and_verify_publish(page, init_url, page_name, "স্টোরি", delay_min, delay_max)
            if verified:
                self._inc_stat(success=1)
                self.log_message(f"✅ [{page_name}] স্টোরি ১০০% সফলভাবে শেয়ার হয়েছে: {fname}", "success")
                return True
            self._inc_stat(errors=1)
            return False

        self.log_message(f"❌ [{page_name}] স্টোরি Share বাটন পাওয়া যায়নি বা অকার্যকর ছিল: {fname}", "error")
        self._inc_stat(errors=1)
        return False

    async def process_single_account(
        self,
        acc,
        acc_idx,
        do_video,
        video_files,
        video_caption,
        post_format,
        video_assign,
        do_story,
        story_files,
        story_title,
        story_link,
        delay_min,
        delay_max,
        is_headless,
        semaphore,
    ):
        async with semaphore:
            if not self.is_tracking:
                return

            account_id = str(acc.get("id"))
            acc_name = acc.get("name", f"Profile-{account_id}")
            user_data_dir = os.path.abspath(f"./browser_sessions/{account_id}")
            os.makedirs(user_data_dir, exist_ok=True)
            cleanup_profile_locks(user_data_dir)
            proxy_cfg = format_proxy(acc.get("proxy"))

            self.log_message(f"🔓 ব্রাউজার ওপেন হচ্ছে: {acc_name} ({account_id})", "info")

            async with async_playwright() as p:
                browser_context = None
                try:
                    browser_context = await p.chromium.launch_persistent_context(
                        user_data_dir=user_data_dir,
                        headless=is_headless,
                        proxy=proxy_cfg,
                        user_agent=DEFAULT_USER_AGENT,
                        viewport={"width": 1280, "height": 800},
                        args=[
                            "--disable-notifications",
                            "--mute-audio",
                            "--disable-blink-features=AutomationControlled",
                            "--disable-infobars",
                            "--no-sandbox",
                            "--disable-dev-shm-usage",
                        ],
                    )
                    await browser_context.add_init_script(STEALTH_INIT_SCRIPT)
                    page = browser_context.pages[0] if browser_context.pages else await browser_context.new_page()

                    async def _auto_handle_js_dialog(dlg):
                        try:
                            if dlg.type in ("beforeunload", "confirm"):
                                await dlg.accept()
                            else:
                                await dlg.dismiss()
                        except Exception:
                            pass

                    page.on("dialog", _auto_handle_js_dialog)

                    ok, state = await self.login_helper.ensure_authenticated(
                        page, browser_context, acc, log_callback=self.log_message
                    )
                    if not ok:
                        self.log_message(f"❌ [{acc_name}] লগইন ব্যর্থ ({state})!", "error")
                        self._inc_stat(errors=1)
                        return

                    all_saved_pages = profile_manager.load_pages()
                    account_pages = [pg for pg in all_saved_pages if str(pg.get("owner_id")) == account_id]
                    if not account_pages:
                        self.log_message(f"🔍 [{acc_name}] সেভড পেজ নেই—ফেসবুক থেকে পেজ খোঁজা হচ্ছে...", "info")
                        account_pages = await self._discover_pages_in_browser(page, account_id)

                    if not account_pages:
                        self.log_message(f"⚠️ [{acc_name}] এই আইডিতে কোনো ফেসবুক পেজ পাওয়া যায়নি!", "error")
                        self._inc_stat(errors=1)
                        return

                    self.log_message(f"📄 [{acc_name}] মোট {len(account_pages)}টি পেজে কাজ চলবে।", "info")

                    for p_idx, pg_info in enumerate(account_pages):
                        if not self.is_tracking or page.is_closed():
                            break
                        await self._wait_if_paused()

                        page_name = pg_info.get("page_name", "Page")
                        page_url = pg_info.get("page_url", "")
                        known_pid = self._extract_numeric_page_id(pg_info)

                        try:
                            switched, resolved_pid = await self._switch_to_facebook_page(
                                page, page_name, page_url, known_pid=known_pid, owner_id=account_id
                            )
                            if not switched:
                                self.log_message(f"⏭️ [{acc_name}] '{page_name}' পেজে সুইচ করা যায়নি, পরের পেজে যাচ্ছে।", "error")
                                self._inc_stat(errors=1)
                                continue

                            asset_id = resolved_pid or known_pid or ""

                            self._inc_stat(scanned=1)
                            self.log_message(f"📌 প্রসেসড পেজ: {page_name} ({acc_name})", "info")

                            if do_video and video_files:
                                if "rotate" in video_assign.lower():
                                    v_list = [video_files[(acc_idx + p_idx) % len(video_files)]]
                                else:
                                    v_list = list(video_files)

                                for v_path in v_list:
                                    if not self.is_tracking or page.is_closed():
                                        break
                                    await self._wait_if_paused()
                                    try:
                                        await self._upload_video_to_meta_suite(
                                            page, asset_id, page_name, v_path, video_caption, post_format, delay_min, delay_max
                                        )
                                    except Exception as vid_err:
                                        self.log_message(f"⚠️ [{page_name}] ভিডিও আপলোড ত্রুটি ({os.path.basename(v_path)}), পরের ভিডিওতে যাচ্ছে: {vid_err}", "error")
                                        self._inc_stat(errors=1)
                                        await self._dismiss_popups(page)

                            effective_story_files = list(story_files or (video_files if (do_story and do_video and video_files) else []))
                            if do_story and effective_story_files:
                                if "rotate" in video_assign.lower():
                                    s_list = [effective_story_files[(acc_idx + p_idx) % len(effective_story_files)]]
                                else:
                                    s_list = list(effective_story_files)

                                for s_path in s_list:
                                    if not self.is_tracking or page.is_closed():
                                        break
                                    await self._wait_if_paused()
                                    try:
                                        await self._upload_story_to_meta_suite(
                                            page, asset_id, page_name, s_path, story_title, story_link, delay_min, delay_max
                                        )
                                    except Exception as st_err:
                                        self.log_message(f"⚠️ [{page_name}] স্টোরি আপলোড ত্রুটি ({os.path.basename(s_path)}), পরের আইটেমে যাচ্ছে: {st_err}", "error")
                                        self._inc_stat(errors=1)
                                        await self._dismiss_popups(page)

                            await self._interruptible_sleep(random.uniform(delay_min, delay_max))
                        except Exception as pg_err:
                            self.log_message(f"⚠️ [{acc_name}] '{page_name}' পেজে ত্রুটি, পরের পেজে আগাচ্ছে: {pg_err}", "error")
                            self._inc_stat(errors=1)
                            await self._dismiss_popups(page)
                            continue

                except Exception as e:
                    self.log_message(f"❌ ব্রাউজার এক্সেপশন ({acc_name}): {e}", "error")
                    self._inc_stat(errors=1)
                finally:
                    if browser_context:
                        try:
                            await browser_context.close()
                        except Exception:
                            pass

    async def run_master_bot(
        self,
        target_accounts,
        do_video,
        video_files,
        video_caption,
        post_format,
        video_assign,
        do_story,
        story_files,
        story_title,
        story_link,
        max_threads,
        delay_min,
        delay_max,
        is_headless,
        auto_clean=True,
    ):
        semaphore = asyncio.Semaphore(max_threads)
        try:
            self.log_message(
                f"🚀 Meta Suite আপলোড ক্যাম্পেইন শুরু: {len(target_accounts)}টি অ্যাকাউন্ট | থ্রেড: {max_threads} | Headless: {is_headless}",
                "info",
            )
            tasks = [
                self.process_single_account(
                    acc,
                    idx,
                    do_video,
                    video_files,
                    video_caption,
                    post_format,
                    video_assign,
                    do_story,
                    story_files,
                    story_title,
                    story_link,
                    delay_min,
                    delay_max,
                    is_headless,
                    semaphore,
                )
                for idx, acc in enumerate(target_accounts)
                if self.is_tracking
            ]
            await asyncio.gather(*tasks)

            if auto_clean:
                freed = profile_manager.clean_cache_storage()
                auto_trim_log_files(max_mb=2.0, keep_lines=500)
                self.log_message(f"🧹 অটো স্টোরেজ ক্লিন সম্পন্ন: {freed} MB ক্যাশ ফ্রি হয়েছে!", "info")

            with self.stats_lock:
                sc, su, er = self.stat_scanned, self.stat_success, self.stat_errors
            self.log_message(
                f"🎉 কাজ সম্পন্ন! প্রসেসড পেজ: {sc} | ✅ সফল আপলোড: {su} | ⚠️ ফেইল/স্কিপ: {er}",
                "success",
            )
        finally:
            self.is_tracking = False
            self.is_paused.set()
            self._finish_ui()
            gc.collect()

    def _finish_ui(self):
        def _u():
            if self.winfo_exists():
                self.btn_start.configure(state="normal", fg_color="#2ea043", text="🚀 Start Upload Bot")
                self.btn_pause.configure(state="disabled", text="⏸ Pause", fg_color="#b28f00")
                self.btn_stop.configure(state="disabled", fg_color="#da3633")

        try:
            if self.winfo_exists():
                self.after(0, _u)
        except Exception:
            pass


if __name__ == "__main__":
    ctk.set_appearance_mode("Dark")
    ctk.set_default_color_theme("blue")
    root = ctk.CTk()
    root.withdraw()
    app = FacebookStudioApp(master=root)
    app.protocol("WM_DELETE_WINDOW", root.destroy)
    app.deiconify()
    root.mainloop()