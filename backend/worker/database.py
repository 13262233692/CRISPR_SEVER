import os
from datetime import datetime, timedelta
from sqlalchemy import create_engine, Column, String, Text, DateTime, Integer, Float, ForeignKey
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker, relationship
from dotenv import load_dotenv

load_dotenv()

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://crispr:crispr123@localhost:5432/crispr_db"
)

engine = create_engine(DATABASE_URL, pool_pre_ping=True)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


class AnalysisJob(Base):
    __tablename__ = "analysis_jobs"

    id = Column(String, primary_key=True, index=True)
    status = Column(String, default="PENDING", index=True)
    filename = Column(String)
    total_sequences = Column(Integer, default=0)
    error_message = Column(Text)
    created_at = Column(DateTime, default=datetime.utcnow)
    started_at = Column(DateTime)
    completed_at = Column(DateTime)
    last_heartbeat = Column(DateTime, default=datetime.utcnow)
    worker_pid = Column(Integer)

    off_targets = relationship("OffTargetSite", back_populates="job", cascade="all, delete-orphan")

    def update_heartbeat(self, session):
        self.last_heartbeat = datetime.utcnow()
        session.commit()

    @classmethod
    def find_stuck_jobs(cls, session, timeout_minutes=10):
        threshold = datetime.utcnow() - timedelta(minutes=timeout_minutes)
        return session.query(cls).filter(
            cls.status == "PROCESSING",
            cls.last_heartbeat < threshold
        ).all()

    @classmethod
    def recover_stuck_jobs(cls, session, timeout_minutes=10):
        stuck_jobs = cls.find_stuck_jobs(session, timeout_minutes)
        recovered = []
        for job in stuck_jobs:
            job.status = "FAILED"
            job.error_message = f"Worker process likely killed (OOM or crash). Last heartbeat: {job.last_heartbeat}"
            job.completed_at = datetime.utcnow()
            recovered.append(job.id)
        session.commit()
        return recovered


class OffTargetSite(Base):
    __tablename__ = "off_target_sites"

    id = Column(Integer, primary_key=True, autoincrement=True)
    job_id = Column(String, ForeignKey("analysis_jobs.id"), index=True)
    sequence_name = Column(String, index=True)
    chromosome = Column(String)
    position = Column(Integer)
    mismatches = Column(Integer)
    score = Column(Float)
    target_sequence = Column(String)
    genomic_context = Column(String)

    job = relationship("AnalysisJob", back_populates="off_targets")


def init_db():
    Base.metadata.create_all(bind=engine)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
