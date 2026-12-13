"use server";

import { fetchUserContribution, getGithubToken } from "@/module/github/github";
import { Octokit } from "octokit";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";

export async function getContributionGraph(year?: number) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    throw new Error("Unauthorized");
  }
  const token = await getGithubToken();
  if (!token) {
    throw new Error("No GitHub token found");
  }
  const { data: user } = await new Octokit({
    auth: token,
  }).rest.users.getAuthenticated();

  const now = new Date();
  // Only years from GitHub account creation onward have contributions
  const accountCreatedAt = user.created_at ? new Date(user.created_at) : null;
  // Default to trailing 12 months; selector lets user pin a calendar year
  const end = year ? (year === now.getFullYear() ? new Date(now) : new Date(Date.UTC(year, 11, 31, 23, 59, 59))) : new Date(now);
  const from = year
    ? new Date(Date.UTC(year, 0, 1))
    : new Date(Date.UTC(now.getFullYear() - 1, now.getMonth(), now.getDate()));

  const calendar = await fetchUserContribution(token, user.login, {
    from: from.toISOString(),
    to: end.toISOString(),
  });

  if (!calendar) {
    throw new Error("Failed to fetch contribution data");
  }

  const contributions = calendar.weeks.flatMap((week: { contributionDays: Array<{ date: string; contributionCount: number; color: string }> }) =>
      week.contributionDays.map((day: { date: string; contributionCount: number; color: string }) => ({
          date: day.date,
          count: day.contributionCount,
          color: day.color,
          level: Math.min(4, Math.floor(day.contributionCount / 3))
      }))
  );

  // Completed AI reviews per day, for the contribution heatmap (scoped to year)
  const reviews = await prisma.codeReview.findMany({
    where: {
      userId: session.user.id,
      status: "completed",
      createdAt: { gte: from, lte: end },
    },
    select: { createdAt: true },
  });

  const reviewsPerDay = new Map<string, number>();
  for (const review of reviews) {
    const date = review.createdAt.toISOString().split("T")[0];
    reviewsPerDay.set(date, (reviewsPerDay.get(date) ?? 0) + 1);
  }

  return {
      contributions,
      totalContributions: calendar.totalContributions,
      reviewsPerDay: Object.fromEntries(reviewsPerDay),
      githubCreatedAt: accountCreatedAt ? accountCreatedAt.toISOString() : null,
  }
}

export async function getDashboardStats() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    throw new Error("Unauthorized");
  }

  // DB-backed stats always work; GitHub-backed ones degrade to 0 when the
  // connected token is stale/revoked instead of failing the whole dashboard.
  const [totalRepos, totalAIReviews] = await Promise.all([
    prisma.repository.count({ where: { userId: session.user.id } }),
    prisma.codeReview.count({
      where: { userId: session.user.id, status: "completed" },
    }),
  ]);

  const token = await getGithubToken();
  if (!token) {
    return { totalRepos, totalCommits: 0, totalPRs: 0, totalAIReviews };
  }

  try {
    const octokit = new Octokit({ auth: token });
    const { data: user } = await octokit.rest.users.getAuthenticated();
    const [calendar, prs] = await Promise.all([
      fetchUserContribution(token, user.login),
      octokit.rest.search.issuesAndPullRequests({
        q: `is:pr author:${user.login} `,
      }),
    ]);

    return {
      totalRepos,
      totalCommits: calendar?.totalContributions || 0,
      totalPRs: prs.data.total_count || 0,
      totalAIReviews,
    };
  } catch (error) {
    console.warn(
      "GitHub stats unavailable (token may need re-sign-in):",
      error instanceof Error ? error.message : error,
    );
    return { totalRepos, totalCommits: 0, totalPRs: 0, totalAIReviews };
  }
}

export async function getMonthlyActivity() {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session) {
      throw new Error("Unauthorized");
    }
    const token = await getGithubToken();
    if (!token) {
      throw new Error("No GitHub token found");
    }
    const octokit = new Octokit({
      auth: token,
    });

    const { data: user } = await octokit.rest.users.getAuthenticated();

    const calendar = await fetchUserContribution(token, user.login);

    const monthlyData: {
      [key: string]: { commits: number; prs: number; reviews: number };
    } = {};

    const monthsNames = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];

    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const monthKey = `${monthsNames[date.getMonth()]} ${date.getFullYear()}`;
      monthlyData[monthKey] = { commits: 0, prs: 0, reviews: 0 };
    }

    calendar?.weeks.forEach((week: { contributionDays: Array<{ date: string; contributionCount: number }> }) => {
      week.contributionDays.forEach((day: { date: string; contributionCount: number }) => {
        const date = new Date(day.date);
        const monthKey = `${
          monthsNames[date.getMonth()]
        } ${date.getFullYear()}`;
        if (monthlyData[monthKey]) {
          monthlyData[monthKey].commits += day.contributionCount;
        }
      });
    });

    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

    const { data: prs } = await octokit.rest.search.issuesAndPullRequests({
      q: `is:pr author:${user.login} type:pr created:>=${
        sixMonthsAgo.toISOString().split("T")[0]
      }`,
      per_page: 100,
    });

    prs.items.forEach((pr) => {
      const prDate = new Date(pr.created_at);
      const monthKey = `${
        monthsNames[prDate.getMonth()]
      } ${prDate.getFullYear()}`;
      if (monthlyData[monthKey]) {
        monthlyData[monthKey].prs += 1;
      }
    });

    const reviews = await prisma.codeReview.findMany({
      where: {
        userId: session.user.id,
        status: "completed",
        createdAt: { gte: sixMonthsAgo },
      },
      orderBy: { createdAt: "asc" },
    });

    reviews.forEach((review) => {
      const reviewDate = new Date(review.createdAt);
      const monthKey = `${
        monthsNames[reviewDate.getMonth()]
      } ${reviewDate.getFullYear()}`;
      if (monthlyData[monthKey]) {
        monthlyData[monthKey].reviews += 1;
      }
    });

    return Object.keys(monthlyData).map((name) => ({
      name,
      ...monthlyData[name],
    }));
  } catch (error) {
    console.error("Error fetching monthly activity:", error);
    return null;
  }
}
