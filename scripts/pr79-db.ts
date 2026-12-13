import { prisma } from "@/lib/prisma";

const rows = await prisma.codeReview.findMany({
  where: { owner: "Ansh-dhanani", repo: "codeturtle-test-repo", prNumber: 79 },
  orderBy: { createdAt: "asc" },
  select: { id: true, sha: true, status: true, summary: true, files: true, createdAt: true, updatedAt: true },
});
for (const r of rows) {
  console.log(`id=${r.id} sha=${r.sha?.slice(0, 7)} status=${r.status} created=${r.createdAt.toISOString()} updated=${r.updatedAt.toISOString()}`);
  console.log(`   summarySnippet: ${(r.summary ?? "").slice(0, 200)}`);
}
process.exit(0);
