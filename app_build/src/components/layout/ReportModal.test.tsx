import { describe, expect, test } from "bun:test";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { Report } from "@/db/reports";
import { fireEvent, render, screen } from "@/test/utils";
import { ReportModal } from "./ReportModal";

/** ⚠️ Assertions négatives : `toHaveLength(0)`, pas `not.toBeInTheDocument()`. */

function rapport(over: Partial<Report> = {}): Report {
	return {
		id: 1,
		projects_audited: 12,
		total_vulnerabilities: 37,
		counts: {
			critical: 2,
			high: 5,
			moderate: 10,
			low: 20,
			info: 0,
			unknown: 0,
		},
		details: [],
		created_at: "2026-08-21 09:00:00",
		...over,
	};
}

function TemoinRoute() {
	const { pathname } = useLocation();
	return <span data-testid="route">{pathname}</span>;
}

function monte(
	reportModal: Report | null,
	setReportModal: (v: Report | null) => void = () => {},
) {
	return render(
		<MemoryRouter initialEntries={["/"]}>
			<ReportModal reportModal={reportModal} setReportModal={setReportModal} />
			<Routes>
				<Route path="*" element={<TemoinRoute />} />
			</Routes>
		</MemoryRouter>,
	);
}

describe("ReportModal", () => {
	test("sans rapport, rien n'est monté", () => {
		monte(null);
		expect(screen.queryAllByText("Audit Terminé !")).toHaveLength(0);
	});

	test("avec un rapport, elle affiche les totaux", () => {
		monte(rapport());
		expect(screen.getByText("Audit Terminé !")).toBeInTheDocument();
		expect(screen.getByText("12")).toBeInTheDocument();
		expect(screen.getByText("37")).toBeInTheDocument();
	});

	test("un rapport à zéro vulnérabilité s'affiche quand même", () => {
		// `0` est une valeur légitime : la masquer laisserait la tuile vide.
		monte(rapport({ total_vulnerabilities: 0, projects_audited: 0 }));
		expect(screen.getAllByText("0")).toHaveLength(2);
	});

	test("« Voir tous les rapports » navigue vers /reports", () => {
		monte(rapport());
		fireEvent.click(
			screen.getByRole("button", { name: /Voir tous les rapports/ }),
		);
		expect(screen.getByTestId("route")).toHaveTextContent("/reports");
	});

	test("la navigation ferme aussi la modale", () => {
		const vus: (Report | null)[] = [];
		monte(rapport(), (v) => vus.push(v));
		fireEvent.click(
			screen.getByRole("button", { name: /Voir tous les rapports/ }),
		);
		expect(vus).toContain(null);
	});

	test("affiche le résumé CR sous forme visuelle avec badges d'état", () => {
		const summary =
			"mon-api +2 nouvelles CVEs (Total : 5) +1 CVEs Corrigé - En danger\nmon-front +0 nouvelles CVEs (Total : 0) +0 CVEs Corrigé - Sain";
		render(
			<MemoryRouter initialEntries={["/"]}>
				<ReportModal
					reportModal={rapport()}
					summaryText={summary}
					setReportModal={() => {}}
				/>
			</MemoryRouter>,
		);
		expect(screen.getByText("Résumé pour compte-rendu")).toBeInTheDocument();
		expect(screen.getByText("mon-api")).toBeInTheDocument();
		expect(screen.getByText("mon-front")).toBeInTheDocument();
		expect(screen.getByText("En danger")).toBeInTheDocument();
		expect(screen.getByText("Sain")).toBeInTheDocument();
		expect(screen.getByText("+2 nouvelles")).toBeInTheDocument();
		expect(screen.getByText("+1 corrigée")).toBeInTheDocument();
	});

	test("permet de basculer sur le texte brut et affiche la zone de texte", () => {
		const summary =
			"mon-api +2 nouvelles CVEs (Total : 5) +1 CVEs Corrigé - En danger";
		render(
			<MemoryRouter initialEntries={["/"]}>
				<ReportModal
					reportModal={rapport()}
					summaryText={summary}
					setReportModal={() => {}}
				/>
			</MemoryRouter>,
		);
		const rawBtn = screen.getByRole("button", { name: /Texte brut/i });
		fireEvent.click(rawBtn);
		expect(screen.getByRole("textbox")).toBeInTheDocument();
		expect(screen.getByDisplayValue(summary)).toBeInTheDocument();
	});

	test("affiche les compteurs comparatifs et les sections détaillées de CVE si un rapport précédent est fourni", () => {
		const prev = rapport({
			id: 1,
			details: [
				{
					projectId: 1,
					projectName: "mon-api",
					vulns: [
						{
							package: "old-lib",
							title: "Bug ancien",
							severity: "high",
							cve: "CVE-2020-0001",
							link: null,
							versionRange: null,
						},
					],
				},
			],
		});

		const current = rapport({
			id: 2,
			details: [
				{
					projectId: 1,
					projectName: "mon-api",
					vulns: [
						{
							package: "new-lib",
							title: "Nouveau bug",
							severity: "critical",
							cve: "CVE-2024-9999",
							link: null,
							versionRange: null,
						},
					],
				},
			],
			previousReport: prev,
		});

		render(
			<MemoryRouter initialEntries={["/"]}>
				<ReportModal
					reportModal={current}
					summaryText="mon-api +1 nouvelles CVEs (Total : 1) +1 CVEs Corrigé - En danger"
					setReportModal={() => {}}
				/>
			</MemoryRouter>,
		);

		expect(screen.getByText("Nouvelles CVE")).toBeInTheDocument();
		expect(screen.getByText("CVE Corrigées")).toBeInTheDocument();
		expect(
			screen.getByText(/CVE corrigées depuis la précédente analyse/),
		).toBeInTheDocument();
		expect(screen.getByText(/Nouvelles CVE détectées/)).toBeInTheDocument();
		expect(screen.getByText("old-lib")).toBeInTheDocument();
		expect(screen.getByText("new-lib")).toBeInTheDocument();
	});
});
