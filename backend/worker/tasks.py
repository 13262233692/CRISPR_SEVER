import os
import json
import threading
import traceback
from datetime import datetime
from celery import Celery, Task
from celery.signals import worker_ready
from dotenv import load_dotenv
import redis

from database import SessionLocal, AnalysisJob, OffTargetSite, init_db

load_dotenv()

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
HEARTBEAT_INTERVAL = int(os.getenv("HEARTBEAT_INTERVAL", "30"))
STUCK_JOB_TIMEOUT = int(os.getenv("STUCK_JOB_TIMEOUT", "10"))
JOB_STATUS_CHANNEL = "job_status_update"

celery = Celery(
    "crispr_worker",
    broker=REDIS_URL,
    backend=REDIS_URL,
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
)

redis_client = redis.Redis.from_url(REDIS_URL)


def publish_job_status(job_id, status, update_type="status_change"):
    try:
        message = json.dumps({
            "job_id": job_id,
            "status": status,
            "update_type": update_type,
            "timestamp": datetime.utcnow().isoformat()
        })
        redis_client.publish(JOB_STATUS_CHANNEL, message)
        print(f"[Status Publish] Job {job_id} -> {status}")
    except Exception as e:
        print(f"[Status Publish] Error: {e}")

celery.conf.update(
    task_track_started=True,
    task_time_limit=3600,
    task_soft_time_limit=3300,
    worker_prefetch_multiplier=1,
    worker_max_tasks_per_child=10,
)


class HeartbeatTask(Task):
    abstract = True

    def on_success(self, retval, task_id, args, kwargs):
        pass

    def on_failure(self, exc, task_id, args, kwargs, einfo):
        db = SessionLocal()
        try:
            job = db.query(AnalysisJob).filter(AnalysisJob.id == task_id).first()
            if job:
                job.status = "FAILED"
                job.error_message = str(exc) + "\n" + str(einfo)
                job.completed_at = datetime.utcnow()
                db.commit()
                publish_job_status(task_id, "FAILED")
        finally:
            db.close()


@worker_ready.connect
def on_worker_ready(sender, **kwargs):
    db = SessionLocal()
    try:
        recovered = AnalysisJob.recover_stuck_jobs(db, STUCK_JOB_TIMEOUT)
        if recovered:
            print(f"[Worker Startup] Recovered {len(recovered)} stuck jobs: {recovered}")
    except Exception as e:
        print(f"[Worker Startup] Error recovering stuck jobs: {e}")
    finally:
        db.close()


def start_heartbeat(task_id, stop_event):
    db = SessionLocal()
    try:
        while not stop_event.is_set():
            job = db.query(AnalysisJob).filter(AnalysisJob.id == task_id).first()
            if job and job.status == "PROCESSING":
                job.update_heartbeat(db)
            stop_event.wait(HEARTBEAT_INTERVAL)
    except Exception as e:
        print(f"[Heartbeat] Error for task {task_id}: {e}")
    finally:
        db.close()


def parse_fasta(file_path):
    from Bio import SeqIO
    sequences = []
    for record in SeqIO.parse(file_path, "fasta"):
        sequences.append({
            "id": record.id,
            "seq": str(record.seq),
            "description": record.description
        })
    return sequences


def predict_off_targets(sequence_name, sequence, db, job_id):
    import random
    results = []
    seq_len = len(sequence)

    for i in range(0, seq_len, 23):
        if i + 23 > seq_len:
            break
        target = sequence[i:i + 23]
        if target.endswith("GG"):
            num_off_targets = random.randint(0, 5)
            for ot_idx in range(num_off_targets):
                mismatches = random.randint(0, 4)
                score = 100.0 - (mismatches * 20) - random.uniform(0, 10)
                off_target = OffTargetSite(
                    job_id=job_id,
                    sequence_name=sequence_name,
                    chromosome=f"chr{random.randint(1, 22)}",
                    position=random.randint(1000000, 100000000),
                    mismatches=mismatches,
                    score=max(0, score),
                    target_sequence=target,
                    genomic_context=f"context_{ot_idx}"
                )
                results.append(off_target)
    return results


@celery.task(base=HeartbeatTask, bind=True, name="crispr.analyze")
def analyze_fasta(self, file_path, job_id, filename):
    stop_event = threading.Event()
    heartbeat_thread = None
    db = SessionLocal()

    try:
        job = db.query(AnalysisJob).filter(AnalysisJob.id == job_id).first()
        if not job:
            job = AnalysisJob(
                id=job_id,
                filename=filename,
                status="PROCESSING",
                started_at=datetime.utcnow(),
                last_heartbeat=datetime.utcnow(),
                worker_pid=os.getpid()
            )
            db.add(job)
        else:
            job.status = "PROCESSING"
            job.started_at = datetime.utcnow()
            job.last_heartbeat = datetime.utcnow()
            job.worker_pid = os.getpid()
        db.commit()
        publish_job_status(job_id, "PROCESSING")

        heartbeat_thread = threading.Thread(
            target=start_heartbeat,
            args=(job_id, stop_event),
            daemon=True
        )
        heartbeat_thread.start()

        sequences = parse_fasta(file_path)
        job.total_sequences = len(sequences)
        db.commit()

        all_off_targets = []
        for seq in sequences:
            off_targets = predict_off_targets(seq["id"], seq["seq"], db, job_id)
            all_off_targets.extend(off_targets)

        db.bulk_save_objects(all_off_targets)

        job.status = "COMPLETED"
        job.completed_at = datetime.utcnow()
        db.commit()
        publish_job_status(job_id, "COMPLETED", "completed")

        return {
            "job_id": job_id,
            "status": "COMPLETED",
            "total_sequences": len(sequences),
            "off_targets_found": len(all_off_targets)
        }

    except MemoryError as e:
        job = db.query(AnalysisJob).filter(AnalysisJob.id == job_id).first()
        if job:
            job.status = "FAILED"
            job.error_message = f"Memory Error (OOM): {str(e)}"
            job.completed_at = datetime.utcnow()
            db.commit()
            publish_job_status(job_id, "FAILED")
        raise
    except Exception as e:
        job = db.query(AnalysisJob).filter(AnalysisJob.id == job_id).first()
        if job:
            job.status = "FAILED"
            job.error_message = f"{str(e)}\n{traceback.format_exc()}"
            job.completed_at = datetime.utcnow()
            db.commit()
            publish_job_status(job_id, "FAILED")
        raise
    finally:
        stop_event.set()
        if heartbeat_thread:
            heartbeat_thread.join(timeout=5)
        db.close()
        if os.path.exists(file_path):
            try:
                os.remove(file_path)
            except:
                pass


if __name__ == "__main__":
    init_db()
    celery.start()
