import sys
import asyncio
import random
import logging


class MultiProfileRunner:
    def __init__(self, max_threads=3):
        try:
            self.max_threads = max(1, int(max_threads))
        except (ValueError, TypeError):
            self.max_threads = 3
        self.semaphore = None
        self.is_running = False
        self._active_tasks = set()

    async def _worker_task(self, task_func, account, log_callback=None, timeout_sec=180.0, max_retries=2):
        async with self.semaphore:
            if not self.is_running:
                return False

            acc_id = account.get("id", "")
            acc_name = account.get("name") or account.get("fb_uid") or f"Profile-{acc_id}"
            await asyncio.sleep(random.uniform(0.5, 1.5))

            attempt = 0
            while attempt <= max_retries and self.is_running:
                try:
                    if attempt > 0 and log_callback:
                        log_callback(f"[Queue Worker] 🔄 পুনঃচেষ্টা [{attempt}/{max_retries}]: {acc_name}", "warning")
                    elif log_callback:
                        log_callback(f"[Queue Worker] 🚀 প্রোফাইল রান হচ্ছে: {acc_name} (ID: {acc_id})", "info")

                    if asyncio.iscoroutinefunction(task_func):
                        res = await asyncio.wait_for(task_func(account), timeout=timeout_sec)
                    else:
                        res = await asyncio.wait_for(asyncio.to_thread(task_func, account), timeout=timeout_sec)

                    if res is False:
                        raise RuntimeError("Task returned False")

                    if self.is_running and log_callback:
                        log_callback(f"[Queue Worker] ✅ সম্পন্ন: {acc_name}", "success")
                    return True

                except asyncio.TimeoutError:
                    attempt += 1
                    if log_callback:
                        log_callback(f"[Queue Worker] ⏱️ টাইমআউট এরর ({acc_name}): সময়সীমা পার হয়েছে।", "error")
                except asyncio.CancelledError:
                    if log_callback:
                        log_callback(f"[Queue Worker] ⏹️ কাজ বাতিল করা হয়েছে: {acc_name}", "warning")
                    raise
                except Exception as e:
                    attempt += 1
                    if log_callback:
                        log_callback(f"[Queue Worker] ❌ এরর ({acc_name}): {str(e)[:60]}", "error")
                    logging.error(f"MultiProfileRunner worker error for {acc_name}: {e}")

                if attempt <= max_retries and self.is_running:
                    await asyncio.sleep(2.0)

            return False

    async def run_batch(self, accounts_list, task_func, max_concurrent=3, timeout_sec=180.0, max_retries=2, log_callback=None):
        if not accounts_list:
            if log_callback:
                log_callback("⚠️ রান করার জন্য কোনো অ্যাকাউন্ট পাওয়া যায়নি!", "warning")
            return {"success": 0, "failed": 0, "details": []}

        try:
            self.max_threads = max(1, int(max_concurrent))
        except (ValueError, TypeError):
            self.max_threads = 3

        self.semaphore = asyncio.Semaphore(self.max_threads)
        self.is_running = True
        self._active_tasks.clear()

        if log_callback:
            log_callback(f"মাল্টি-প্রোফাইল রানার শুরু: মোট {len(accounts_list)} টি অ্যাকাউন্ট | কনকারেন্ট লিমিট: {self.max_threads}", "warning")

        task_mapping = {}
        for acc in accounts_list:
            if not self.is_running:
                break
            task = asyncio.create_task(self._worker_task(task_func, acc, log_callback, timeout_sec, max_retries))
            self._active_tasks.add(task)
            task_mapping[task] = acc
            task.add_done_callback(self._active_tasks.discard)

        results = {"success": 0, "failed": 0, "details": []}
        try:
            if task_mapping:
                completed_tasks = await asyncio.gather(*list(task_mapping.keys()), return_exceptions=True)
                for task, res in zip(task_mapping.keys(), completed_tasks):
                    acc = task_mapping[task]
                    acc_name = acc.get("name") or acc.get("id") or "Unknown"
                    if isinstance(res, bool) and res:
                        results["success"] += 1
                        results["details"].append({"account": acc_name, "status": "Success"})
                    else:
                        results["failed"] += 1
                        results["details"].append({"account": acc_name, "status": "Failed"})
        finally:
            self.is_running = False
            self._active_tasks.clear()

        if log_callback:
            log_callback(f"🎉 সমস্ত ব্যাচ টাস্ক সম্পন্ন! সফল: {results['success']}, ব্যর্থ: {results['failed']}", "success")
        return results

    def stop_batch(self):
        self.is_running = False
        for task in list(self._active_tasks):
            if not task.done():
                task.cancel()
        self._active_tasks.clear()

    @staticmethod
    def setup_windows_event_loop():
        if sys.platform == "win32":
            try:
                asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())
            except Exception:
                pass