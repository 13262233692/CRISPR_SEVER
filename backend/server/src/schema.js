const { gql } = require('apollo-server-express');
const { AnalysisJob, OffTargetSite, sequelize } = require('./db');

const JOB_UPDATED_CHANNEL = 'job:updated';

const typeDefs = gql`
  type AnalysisJob {
    id: ID!
    status: String!
    filename: String
    total_sequences: Int
    error_message: String
    created_at: String
    started_at: String
    completed_at: String
    off_targets: [OffTargetSite!]
    heatmap_data: HeatmapData
  }

  type OffTargetSite {
    id: ID!
    sequence_name: String
    chromosome: String
    position: Int
    mismatches: Int
    score: Float
    target_sequence: String
  }

  type HeatmapData {
    x_categories: [String!]
    y_categories: [String!]
    values: [[Int!]]
  }

  type JobUpdate {
    job: AnalysisJob!
    update_type: String!
  }

  type Query {
    getJob(id: ID!): AnalysisJob
    listJobs(limit: Int, offset: Int): [AnalysisJob!]!
  }

  type Mutation {
    createJob(id: ID!, filename: String!): AnalysisJob!
  }

  type Subscription {
    jobUpdated(jobId: ID!): JobUpdate!
  }
`;

function createResolvers(pubsub) {
  return {
    Query: {
      getJob: async (_, { id }) => {
        return await AnalysisJob.findByPk(id);
      },
      listJobs: async (_, { limit = 20, offset = 0 }) => {
        return await AnalysisJob.findAll({
          order: [['created_at', 'DESC']],
          limit,
          offset
        });
      }
    },
    Mutation: {
      createJob: async (_, { id, filename }) => {
        return await AnalysisJob.create({
          id,
          filename,
          status: 'PENDING'
        });
      }
    },
    Subscription: {
      jobUpdated: {
        subscribe: async (_, { jobId }) => {
          const asyncIterator = pubsub.asyncIterator(`${JOB_UPDATED_CHANNEL}:${jobId}`);
          return {
            [Symbol.asyncIterator]() {
              return asyncIterator;
            }
          };
        },
        resolve: (payload) => payload
      }
    },
    AnalysisJob: {
      off_targets: async (job) => {
        return await OffTargetSite.findAll({
          where: { job_id: job.id },
          order: [['score', 'DESC']]
        });
      },
      heatmap_data: async (job) => {
        const result = await sequelize.query(`
          SELECT 
            sequence_name,
            mismatches,
            COUNT(*) as count
          FROM off_target_sites
          WHERE job_id = :jobId
          GROUP BY sequence_name, mismatches
          ORDER BY sequence_name, mismatches
        `, {
          replacements: { jobId: job.id },
          type: sequelize.QueryTypes.SELECT
        });

        const seqNames = [...new Set(result.map(r => r.sequence_name))];
        const mismatchLevels = [0, 1, 2, 3, 4];

        const matrix = seqNames.map(seq => 
          mismatchLevels.map(mm => {
            const found = result.find(r => r.sequence_name === seq && r.mismatches === mm);
            return found ? parseInt(found.count) : 0;
          })
        );

        return {
          x_categories: mismatchLevels.map(m => `${m} mm`),
          y_categories: seqNames,
          values: matrix
        };
      }
    }
  };
}

module.exports = { typeDefs, createResolvers, JOB_UPDATED_CHANNEL };
