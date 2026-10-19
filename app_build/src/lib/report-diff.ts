import type { ReportDetail } from "@/db/reports";
import type { Vulnerability } from "@/lib/parsers/types";

/**
 * Vulnérabilité enrichie pour le comparatif entre deux analyses (rapports).
 */
export type DiffVuln = Vulnerability & {
	projectId: number;
	projectName: string;
	_key: string;
};

export type ProjectAuditState =
	| "Sain"
	| "En amélioration"
	| "En danger"
	| "Vulnérable";

export interface ProjectDiffSummary {
	projectId: number;
	name: string;
	currentTotal: number;
	previousTotal: number;
	newCount: number;
	fixedCount: number;
	etat: ProjectAuditState;
	newVulns: DiffVuln[];
	fixedVulns: DiffVuln[];
}

export interface ReportComparison {
	newVulns: DiffVuln[];
	fixedVulns: DiffVuln[];
	unchangedVulns: DiffVuln[];
	projects: ProjectDiffSummary[];
	summaryText: string;
}

export interface AuditedProjectMeta {
	id: number;
	name: string;
	total?: number;
}

export interface ComputeReportComparisonOptions {
	auditedProjects?: AuditedProjectMeta[];
	errorProjectNames?: string[];
}

/**
 * Construit la clé unique d'une vulnérabilité au sein d'un projet pour le diff.
 */
export function buildVulnDiffKey(
	projectId: number,
	vuln: Pick<Vulnerability, "package" | "cve" | "title">,
): string {
	return `${projectId}-${vuln.package}-${vuln.cve || vuln.title}`;
}

/**
 * Extrait l'ensemble des clés de vulnérabilités d'une liste de détails de rapport.
 */
export function reportVulnKeys(details: ReportDetail[]): Set<string> {
	const keys = new Set<string>();
	for (const d of details) {
		for (const v of d.vulns ?? []) {
			keys.add(buildVulnDiffKey(d.projectId, v));
		}
	}
	return keys;
}

/**
 * Vérifie si deux listes de détails de rapport contiennent exactement les mêmes vulnérabilités.
 */
export function areReportDetailsIdentical(
	a: ReportDetail[],
	b: ReportDetail[],
): boolean {
	const keysA = reportVulnKeys(a);
	const keysB = reportVulnKeys(b);
	if (keysA.size !== keysB.size) return false;
	for (const k of keysA) {
		if (!keysB.has(k)) return false;
	}
	return true;
}

/**
 * Compare l'analyse courante (`currentDetails`) avec la précédente analyse (`prevDetails`)
 * afin de faire remonter les nouvelles CVE, les CVE corrigées, les failles persistantes
 * et le résumé projet par projet pour le compte-rendu.
 */
export function computeReportComparison(
	currentDetails: ReportDetail[] = [],
	prevDetails?: ReportDetail[] | null,
	options?: ComputeReportComparisonOptions,
): ReportComparison {
	const hasPrevReport = Array.isArray(prevDetails);
	const auditedMap = options?.auditedProjects
		? new Map(options.auditedProjects.map((p) => [p.id, p]))
		: null;

	// Table des projets connus dans l'analyse courante (pour remapper par nom si un ID a changé)
	const currentProjectIds = new Set<number>();
	const currentIdByName = new Map<string, number>();

	if (auditedMap) {
		for (const p of auditedMap.values()) {
			currentProjectIds.add(p.id);
			if (!currentIdByName.has(p.name)) {
				currentIdByName.set(p.name, p.id);
			}
		}
	}
	for (const d of currentDetails) {
		currentProjectIds.add(d.projectId);
		if (!currentIdByName.has(d.projectName)) {
			currentIdByName.set(d.projectName, d.projectId);
		}
	}

	const projectStats = new Map<
		number,
		{
			projectId: number;
			name: string;
			currentTotal: number;
			previousTotal: number;
			newVulns: DiffVuln[];
			fixedVulns: DiffVuln[];
		}
	>();

	const ensureProject = (projectId: number, name: string) => {
		let entry = projectStats.get(projectId);
		if (!entry) {
			entry = {
				projectId,
				name,
				currentTotal: 0,
				previousTotal: 0,
				newVulns: [],
				fixedVulns: [],
			};
			projectStats.set(projectId, entry);
		}
		return entry;
	};

	if (auditedMap) {
		for (const p of auditedMap.values()) {
			const entry = ensureProject(p.id, p.name);
			if (typeof p.total === "number") {
				entry.currentTotal = p.total;
			}
		}
	}

	const currentVulns = new Map<string, DiffVuln>();
	for (const d of currentDetails) {
		const entry = ensureProject(d.projectId, d.projectName);
		const vulns = d.vulns ?? [];
		entry.currentTotal = Math.max(entry.currentTotal, vulns.length);
		for (const v of vulns) {
			const key = buildVulnDiffKey(d.projectId, v);
			currentVulns.set(key, {
				...v,
				projectId: d.projectId,
				projectName: d.projectName,
				_key: key,
			});
		}
	}

	const prevVulns = new Map<string, DiffVuln>();
	if (hasPrevReport && prevDetails) {
		for (const d of prevDetails) {
			// Si le projet a été recréé sous un nouvel ID avec le même nom
			const resolvedProjectId = currentProjectIds.has(d.projectId)
				? d.projectId
				: (currentIdByName.get(d.projectName) ?? d.projectId);

			// Si une liste explicite de projets audités est fournie (ex: filtre par tag ou projet en erreur),
			// on ignore les projets de l'ancien rapport qui n'ont pas été audités avec succès.
			if (auditedMap && !auditedMap.has(resolvedProjectId)) {
				continue;
			}

			const entry = ensureProject(resolvedProjectId, d.projectName);
			const vulns = d.vulns ?? [];
			entry.previousTotal += vulns.length;
			for (const v of vulns) {
				const key = buildVulnDiffKey(resolvedProjectId, v);
				prevVulns.set(key, {
					...v,
					projectId: resolvedProjectId,
					projectName: entry.name,
					_key: key,
				});
			}
		}
	}

	const newVulns: DiffVuln[] = [];
	const unchangedVulns: DiffVuln[] = [];
	for (const [key, v] of currentVulns.entries()) {
		if (!prevVulns.has(key)) {
			newVulns.push(v);
			projectStats.get(v.projectId)?.newVulns.push(v);
		} else {
			unchangedVulns.push(v);
		}
	}

	const fixedVulns: DiffVuln[] = [];
	if (hasPrevReport) {
		for (const [key, v] of prevVulns.entries()) {
			if (!currentVulns.has(key)) {
				fixedVulns.push(v);
				projectStats.get(v.projectId)?.fixedVulns.push(v);
			}
		}
	}

	const projects: ProjectDiffSummary[] = [];
	for (const p of projectStats.values()) {
		const newCount = p.newVulns.length;
		const fixedCount = hasPrevReport
			? Math.max(
					p.fixedVulns.length,
					Math.max(0, p.previousTotal + newCount - p.currentTotal),
				)
			: 0;

		if (p.currentTotal === 0 && fixedCount === 0 && newCount === 0) {
			continue;
		}

		const etat: ProjectAuditState =
			p.currentTotal === 0
				? "Sain"
				: hasPrevReport && p.currentTotal < p.previousTotal
					? "En amélioration"
					: newCount > 0
						? "En danger"
						: fixedCount > 0
							? "En amélioration"
							: "Vulnérable";

		projects.push({
			projectId: p.projectId,
			name: p.name,
			currentTotal: p.currentTotal,
			previousTotal: p.previousTotal,
			newCount,
			fixedCount,
			etat,
			newVulns: p.newVulns,
			fixedVulns: p.fixedVulns,
		});
	}

	let summaryText = "";
	if (options?.errorProjectNames) {
		for (const errName of options.errorProjectNames) {
			summaryText += `${errName} - Erreur d'audit\n`;
		}
	}
	for (const p of projects) {
		summaryText += `${p.name} +${p.newCount} nouvelles CVEs (Total : ${p.currentTotal}) +${p.fixedCount} CVEs Corrigé - ${p.etat}\n`;
	}

	return {
		newVulns,
		fixedVulns,
		unchangedVulns,
		projects,
		summaryText,
	};
}
