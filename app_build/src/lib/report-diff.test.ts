import { describe, expect, test } from "bun:test";
import type { ReportDetail } from "@/db/reports";
import type { Vulnerability } from "./parsers/types";
import {
	areReportDetailsIdentical,
	buildVulnDiffKey,
	computeReportComparison,
} from "./report-diff";

function makeVuln(over: Partial<Vulnerability> = {}): Vulnerability {
	return {
		package: "lodash",
		severity: "high",
		title: "Prototype pollution",
		cve: "CVE-2021-23337",
		link: null,
		versionRange: "<4.17.21",
		fixedIn: "4.17.21",
		...over,
	};
}

describe("lib/report-diff — buildVulnDiffKey & areReportDetailsIdentical", () => {
	test("buildVulnDiffKey compose projectId, package et cve ou title", () => {
		expect(buildVulnDiffKey(1, makeVuln())).toBe("1-lodash-CVE-2021-23337");
		expect(
			buildVulnDiffKey(2, makeVuln({ cve: null, title: "Custom bug" })),
		).toBe("2-lodash-Custom bug");
	});

	test("areReportDetailsIdentical identifie les détails équivalents", () => {
		const a: ReportDetail[] = [
			{ projectId: 1, projectName: "API", vulns: [makeVuln()] },
		];
		const b: ReportDetail[] = [
			{ projectId: 1, projectName: "API", vulns: [makeVuln()] },
		];
		expect(areReportDetailsIdentical(a, b)).toBe(true);

		const c: ReportDetail[] = [
			{
				projectId: 1,
				projectName: "API",
				vulns: [makeVuln({ cve: "CVE-OTHER" })],
			},
		];
		expect(areReportDetailsIdentical(a, c)).toBe(false);
	});
});

describe("lib/report-diff — computeReportComparison", () => {
	test("sans précédent rapport, toutes les vulnérabilités courantes sont nouvelles", () => {
		const current: ReportDetail[] = [
			{
				projectId: 1,
				projectName: "Mon Projet",
				vulns: [makeVuln()],
			},
		];
		const result = computeReportComparison(current, null);
		expect(result.newVulns).toHaveLength(1);
		expect(result.fixedVulns).toHaveLength(0);
		expect(result.projects).toHaveLength(1);
		expect(result.projects[0]?.name).toBe("Mon Projet");
		expect(result.projects[0]?.newCount).toBe(1);
		expect(result.projects[0]?.fixedCount).toBe(0);
		expect(result.projects[0]?.etat).toBe("En danger");
		expect(result.summaryText).toContain(
			"Mon Projet +1 nouvelles CVEs (Total : 1) +0 CVEs Corrigé - En danger",
		);
	});

	test("détecte correctement les nouvelles CVE et les CVE corrigées entre deux analyses", () => {
		const prev: ReportDetail[] = [
			{
				projectId: 1,
				projectName: "API",
				vulns: [
					makeVuln({ cve: "CVE-OLD-FIXED", package: "old-lib" }),
					makeVuln({ cve: "CVE-PERSISTENT", package: "shared-lib" }),
				],
			},
			{
				projectId: 2,
				projectName: "Uni-OD",
				vulns: [makeVuln({ cve: "CVE-SOLVED", package: "solv" })],
			},
		];

		const current: ReportDetail[] = [
			{
				projectId: 1,
				projectName: "API",
				vulns: [
					makeVuln({ cve: "CVE-PERSISTENT", package: "shared-lib" }),
					makeVuln({ cve: "CVE-NEW-BOMB", package: "new-lib" }),
				],
			},
		];

		const result = computeReportComparison(current, prev, {
			auditedProjects: [
				{ id: 1, name: "API", total: 2 },
				{ id: 2, name: "Uni-OD", total: 0 },
			],
		});

		expect(result.newVulns).toHaveLength(1);
		expect(result.newVulns[0]?.cve).toBe("CVE-NEW-BOMB");
		expect(result.fixedVulns).toHaveLength(2);
		expect(result.fixedVulns.map((v) => v.cve).sort()).toEqual([
			"CVE-OLD-FIXED",
			"CVE-SOLVED",
		]);

		const api = result.projects.find((p) => p.name === "API");
		expect(api?.newCount).toBe(1);
		expect(api?.fixedCount).toBe(1);
		expect(api?.currentTotal).toBe(2);

		const uni = result.projects.find((p) => p.name === "Uni-OD");
		expect(uni?.newCount).toBe(0);
		expect(uni?.fixedCount).toBe(1);
		expect(uni?.currentTotal).toBe(0);
		expect(uni?.etat).toBe("Sain");

		expect(result.summaryText).toContain(
			"Uni-OD +0 nouvelles CVEs (Total : 0) +1 CVEs Corrigé - Sain",
		);
	});

	test("préserve les projets en erreur en tête de résumé", () => {
		const result = computeReportComparison([], null, {
			errorProjectNames: ["Projet En Panne"],
		});
		expect(result.summaryText).toBe("Projet En Panne - Erreur d'audit\n");
	});
});
