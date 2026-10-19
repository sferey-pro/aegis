import type { BunRequest } from "bun";
import { listProjects } from "../db/projects";
import {
	createReport,
	deleteReport,
	getReports,
	type Report,
	type ReportDetail,
} from "../db/reports";
import { getRunsForProject } from "../db/runs";
import {
	areReportDetailsIdentical,
	buildVulnDiffKey,
} from "../lib/report-diff";
import { reportBodySchema } from "../lib/schemas";
import { parseBody } from "../lib/validate";

/**
 * Reconstruit une analyse précédente synthétique à partir de l'historique des runs
 * si la table `reports` ne contient aucun rapport antérieur (ex: historique vidé).
 */
function buildFallbackPreviousReport(
	currentDetails: ReportDetail[],
): Report | null {
	const projects = listProjects().filter((p) => !p.ignored);
	if (projects.length === 0) return null;

	const currentByProject = new Map<number, Set<string>>();
	for (const d of currentDetails) {
		const keys = new Set<string>();
		for (const v of d.vulns ?? []) {
			keys.add(buildVulnDiffKey(d.projectId, v));
		}
		currentByProject.set(d.projectId, keys);
	}

	const fallbackDetails: ReportDetail[] = [];
	let hasAnyPreviousRun = false;
	let totalVulns = 0;
	let latestPrevRanAt = "";
	const counts = {
		critical: 0,
		high: 0,
		moderate: 0,
		low: 0,
		info: 0,
		unknown: 0,
	};

	for (const p of projects) {
		const runs = getRunsForProject(p.id, 10).filter(
			(r) => r.status !== "error",
		);
		if (runs.length < 2) continue;

		const currentKeys = currentByProject.get(p.id) ?? new Set<string>();
		// Cherche le premier run antérieur dont le jeu de vulnérabilités diffère de l'actuel, sinon le run N-1
		const prevRun =
			runs.slice(1).find((r) => {
				const runKeys = new Set(
					(r.vulnerabilities ?? []).map((v) => buildVulnDiffKey(p.id, v)),
				);
				if (runKeys.size !== currentKeys.size) return true;
				for (const k of runKeys) {
					if (!currentKeys.has(k)) return true;
				}
				return false;
			}) ?? runs[1];

		if (!prevRun) continue;
		hasAnyPreviousRun = true;
		if (prevRun.ran_at > latestPrevRanAt) {
			latestPrevRanAt = prevRun.ran_at;
		}
		const vulns = prevRun.vulnerabilities ?? [];
		totalVulns += vulns.length;
		counts.critical += prevRun.counts?.critical ?? 0;
		counts.high += prevRun.counts?.high ?? 0;
		counts.moderate += prevRun.counts?.moderate ?? 0;
		counts.low += prevRun.counts?.low ?? 0;
		counts.info += prevRun.counts?.info ?? 0;
		counts.unknown += prevRun.counts?.unknown ?? 0;

		if (vulns.length > 0) {
			fallbackDetails.push({
				projectId: p.id,
				projectName: p.name,
				vulns,
			});
		}
	}

	if (!hasAnyPreviousRun) return null;

	return {
		id: -1,
		projects_audited: projects.length,
		total_vulnerabilities: totalVulns,
		counts,
		details: fallbackDetails,
		created_at: latestPrevRanAt || new Date().toISOString(),
	};
}

export const reportsRoutes = {
	"/api/reports": {
		async GET() {
			return Response.json(getReports());
		},
		async POST(req: Request) {
			// N35 : `reportBodySchema` existait depuis l'introduction de Zod et
			// n'était branché nulle part. Un corps illisible remontait au gestionnaire
			// d'erreur global en 500, et un corps incomplet cassait au `JSON.stringify`
			// en base — là où toutes les routes validées répondent 400.
			const { data, response } = await parseBody(req, reportBodySchema);
			if (!data) return response;

			const currentDetails = (data.details as ReportDetail[]) || [];
			const existingReports = getReports();
			const previousReport =
				existingReports.find(
					(r) => !areReportDetailsIdentical(r.details, currentDetails),
				) ??
				existingReports[0] ??
				buildFallbackPreviousReport(currentDetails);

			const created = createReport({
				projects_audited: data.projects_audited,
				total_vulnerabilities: data.total_vulnerabilities,
				counts: data.counts,
				details: currentDetails,
			});

			return Response.json({
				...created,
				previousReport,
			});
		},
	},

	"/api/reports/:id": {
		async DELETE(req: BunRequest<"/api/reports/:id">) {
			// N37 : 404 si rien n'a été supprimé.
			if (!deleteReport(parseInt(req.params.id, 10))) {
				return Response.json(
					{ error: "Compte-rendu introuvable" },
					{ status: 404 },
				);
			}
			return Response.json({ success: true });
		},
	},
};
