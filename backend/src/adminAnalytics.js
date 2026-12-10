import {
  getApplicationsCollection,
  getTelemetrySessionsCollection,
  getAdaptationEventsCollection,
} from "./database.js";

function roundNumber(value, decimals = 1) {
  const num = Number(value);

  if (!Number.isFinite(num)) {
    return 0;
  }

  const factor = 10 ** decimals;
  return Math.round(num * factor) / factor;
}

/**
 * Aggregates anonymized application, telemetry session, and adaptation
 * analytics directly in MongoDB without loading full collections into memory.
 */
export async function getAdminAnalytics({
  getApplications = getApplicationsCollection,
  getTelemetrySessions = getTelemetrySessionsCollection,
  getAdaptationEvents = getAdaptationEventsCollection,
} = {}) {
  const applications = getApplications();
  const telemetrySessions = getTelemetrySessions();
  const adaptationEvents = getAdaptationEvents();

  const [
    totalApplications,
    applicationTrend,
    telemetryFacetResult,
    adaptationFacetResult,
  ] = await Promise.all([
    applications.countDocuments(),

    applications
      .aggregate([
        { $match: { submittedAt: { $type: "date" } } },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$submittedAt",
              },
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: -1 } },
        { $limit: 14 },
        { $sort: { _id: 1 } },
        { $project: { _id: 0, date: "$_id", count: 1 } },
      ])
      .toArray(),

    telemetrySessions
      .aggregate([
        {
          $facet: {
            summary: [
              {
                $group: {
                  _id: null,
                  totalSessions: { $sum: 1 },
                  averageFrictionScore: { $avg: "$currentScore" },
                  averagePeakFrictionScore: { $avg: "$peakScore" },
                  peakFrictionScore: { $max: "$peakScore" },
                  totalTelemetryEvents: { $sum: "$telemetryEventCount" },
                },
              },
            ],
            severityBreakdown: [
              {
                $group: {
                  _id: "$severity",
                  count: { $sum: 1 },
                },
              },
              {
                $project: {
                  _id: 0,
                  severity: { $ifNull: ["$_id", "Low"] },
                  count: 1,
                },
              },
            ],
            dailyTrend: [
              { $match: { startedAt: { $type: "date" } } },
              {
                $group: {
                  _id: {
                    $dateToString: {
                      format: "%Y-%m-%d",
                      date: "$startedAt",
                    },
                  },
                  sessions: { $sum: 1 },
                  averageScore: { $avg: "$currentScore" },
                  peakScore: { $max: "$peakScore" },
                },
              },
              { $sort: { _id: -1 } },
              { $limit: 14 },
              { $sort: { _id: 1 } },
              {
                $project: {
                  _id: 0,
                  date: "$_id",
                  sessions: 1,
                  averageScore: 1,
                  peakScore: 1,
                },
              },
            ],
          },
        },
      ])
      .toArray(),

    adaptationEvents
      .aggregate([
        {
          $facet: {
            summary: [
              {
                $group: {
                  _id: null,
                  totalAdaptations: { $sum: 1 },
                  automaticAdaptations: {
                    $sum: {
                      $cond: [{ $eq: ["$adaptationType", "automatic"] }, 1, 0],
                    },
                  },
                  manualAdaptations: {
                    $sum: {
                      $cond: [{ $eq: ["$adaptationType", "manual"] }, 1, 0],
                    },
                  },
                  successfulAdaptations: {
                    $sum: {
                      $cond: [{ $eq: ["$status", "generated"] }, 1, 0],
                    },
                  },
                  failedAdaptations: {
                    $sum: {
                      $cond: [{ $eq: ["$status", "failed"] }, 1, 0],
                    },
                  },
                },
              },
            ],
            providerBreakdown: [
              {
                $group: {
                  _id: "$provider",
                  count: { $sum: 1 },
                },
              },
              { $sort: { count: -1 } },
              {
                $project: {
                  _id: 0,
                  provider: { $ifNull: ["$_id", "unknown"] },
                  count: 1,
                },
              },
            ],
            recentActivity: [
              { $sort: { createdAt: -1 } },
              { $limit: 10 },
              {
                $project: {
                  _id: 0,
                  eventId: 1,
                  adaptationType: 1,
                  provider: 1,
                  status: 1,
                  score: 1,
                  severity: 1,
                  createdAt: 1,
                },
              },
            ],
          },
        },
      ])
      .toArray(),
  ]);

  const telemetryFacet = telemetryFacetResult?.[0] || {};
  const telemetrySummary = telemetryFacet.summary?.[0] || {};
  const adaptationFacet = adaptationFacetResult?.[0] || {};
  const adaptationSummary = adaptationFacet.summary?.[0] || {};

  return {
    overview: {
      totalApplications: Number(totalApplications) || 0,
      totalTelemetrySessions: Number(telemetrySummary.totalSessions) || 0,
      totalTelemetryEvents:
        Number(telemetrySummary.totalTelemetryEvents) || 0,
      totalAdaptationEvents: Number(adaptationSummary.totalAdaptations) || 0,
      averageFrictionScore: roundNumber(
        telemetrySummary.averageFrictionScore ?? 0
      ),
      averagePeakFrictionScore: roundNumber(
        telemetrySummary.averagePeakFrictionScore ?? 0
      ),
      peakFrictionScore: Math.round(
        Number(telemetrySummary.peakFrictionScore) || 0
      ),
    },
    adaptations: {
      automatic: Number(adaptationSummary.automaticAdaptations) || 0,
      manual: Number(adaptationSummary.manualAdaptations) || 0,
      successful: Number(adaptationSummary.successfulAdaptations) || 0,
      failed: Number(adaptationSummary.failedAdaptations) || 0,
      providers: Array.isArray(adaptationFacet.providerBreakdown)
        ? adaptationFacet.providerBreakdown
        : [],
    },
    severityBreakdown: Array.isArray(telemetryFacet.severityBreakdown)
      ? telemetryFacet.severityBreakdown
      : [],
    trends: {
      sessions: (Array.isArray(telemetryFacet.dailyTrend)
        ? telemetryFacet.dailyTrend
        : []
      ).map((item) => ({
        date: item.date,
        sessions: Number(item.sessions) || 0,
        averageScore: roundNumber(item.averageScore ?? 0),
        peakScore: Math.round(Number(item.peakScore) || 0),
      })),
      applications: Array.isArray(applicationTrend) ? applicationTrend : [],
    },
    recentActivity: (Array.isArray(adaptationFacet.recentActivity)
      ? adaptationFacet.recentActivity
      : []
    ).map((item) => ({
      eventId: item.eventId || "",
      adaptationType: item.adaptationType || "manual",
      provider: item.provider || "unknown",
      status: item.status || "generated",
      score: Math.round(Number(item.score) || 0),
      severity: item.severity || "Low",
      createdAt:
        item.createdAt instanceof Date
          ? item.createdAt.toISOString()
          : item.createdAt || null,
    })),
    generatedAt: new Date().toISOString(),
  };
}
