require('dotenv').config();
const { Sequelize, DataTypes, Op } = require('sequelize');

const sequelize = new Sequelize(process.env.DATABASE_URL || 'postgresql://crispr:crispr123@localhost:5432/crispr_db', {
  dialect: 'postgres',
  logging: false
});

const AnalysisJob = sequelize.define('AnalysisJob', {
  id: {
    type: DataTypes.STRING,
    primaryKey: true
  },
  status: {
    type: DataTypes.STRING,
    defaultValue: 'PENDING'
  },
  filename: DataTypes.STRING,
  total_sequences: {
    type: DataTypes.INTEGER,
    defaultValue: 0
  },
  error_message: DataTypes.TEXT,
  created_at: {
    type: DataTypes.DATE,
    defaultValue: DataTypes.NOW
  },
  started_at: DataTypes.DATE,
  completed_at: DataTypes.DATE,
  last_heartbeat: DataTypes.DATE,
  worker_pid: DataTypes.INTEGER
}, {
  tableName: 'analysis_jobs',
  timestamps: false,
  underscored: true
});

const OffTargetSite = sequelize.define('OffTargetSite', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },
  job_id: {
    type: DataTypes.STRING,
    references: {
      model: 'analysis_jobs',
      key: 'id'
    }
  },
  sequence_name: DataTypes.STRING,
  chromosome: DataTypes.STRING,
  position: DataTypes.INTEGER,
  mismatches: DataTypes.INTEGER,
  score: DataTypes.FLOAT,
  target_sequence: DataTypes.STRING,
  genomic_context: DataTypes.STRING
}, {
  tableName: 'off_target_sites',
  timestamps: false,
  underscored: true
});

AnalysisJob.hasMany(OffTargetSite, { foreignKey: 'job_id' });
OffTargetSite.belongsTo(AnalysisJob, { foreignKey: 'job_id' });

module.exports = {
  sequelize,
  AnalysisJob,
  OffTargetSite,
  Op
};
