import os
import time
from dotenv import load_dotenv
from database import SessionLocal, AnalysisJob, init_db

load_dotenv()

CHECK_INTERVAL = int(os.getenv("MONITOR_CHECK_INTERVAL", "60"))
STUCK_JOB_TIMEOUT = int(os.getenv("STUCK_JOB_TIMEOUT", "10"))


def run_monitor():
    print(f"[Monitor] Starting stuck job monitor (check interval: {CHECK_INTERVAL}s, timeout: {STUCK_JOB_TIMEOUT}m)")
    while True:
        db = SessionLocal()
        try:
            recovered = AnalysisJob.recover_stuck_jobs(db, STUCK_JOB_TIMEOUT)
            if recovered:
                print(f"[Monitor] Recovered {len(recovered)} stuck jobs: {recovered}")
        except Exception as e:
            print(f"[Monitor] Error checking stuck jobs: {e}")
        finally:
            db.close()
        time.sleep(CHECK_INTERVAL)


if __name__ == "__main__":
    init_db()
    run_monitor()
