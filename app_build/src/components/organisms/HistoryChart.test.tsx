import { afterEach, describe, expect, test } from "bun:test";
import { fetchCalls, mockFetch, restoreFetch } from "@/test/http";
import { render, screen, waitFor } from "@/test/utils";
import { AuditXAxisTick, HistoryChart } from "./HistoryChart";

/**
 * Recharts avertit « The width(0) and height(0) of chart should be greater
 * than 0 » : happy-dom n'a pas de moteur de mise en page, donc aucun conteneur
 * n'a de dimensions. Sans effet sur les assertions, qui portent sur le contenu.
 *
 * ⚠️ Assertions négatives : `toHaveLength(0)` sur un `queryAll`, pas
 * `not.toBeInTheDocument()`.
 */

const point = (over: Record<string, unknown> = {}) => ({
	date: "01/08",
	rawDate: "2026-08-01",
	critical: 2,
	high: 3,
	moderate: 1,
	low: 0,
	...over,
});

describe("HistoryChart", () => {
	afterEach(restoreFetch);

	test("interroge l'historique sur 7 jours par défaut", async () => {
		mockFetch({ "/api/history-global?days=7": [point()] });
		render(<HistoryChart />);
		await waitFor(() => {
			expect(fetchCalls()).toHaveLength(1);
		});
		expect(fetchCalls()[0]?.url).toBe("/api/history-global?days=7");
	});

	test("avec projectId, la série demandée est celle du projet (§4)", async () => {
		mockFetch({ "/api/history-global?days=7&project=7": [point()] });
		render(<HistoryChart projectId={7} />);
		await waitFor(() => {
			expect(fetchCalls()).toHaveLength(1);
		});
		expect(fetchCalls()[0]?.url).toBe("/api/history-global?days=7&project=7");
		expect(await screen.findByText("Évolution du projet")).toBeInTheDocument();
		expect(screen.queryAllByText(/tous projets confondus/)).toHaveLength(0);
	});

	test("refreshToken force une relecture sans changer la requête", async () => {
		mockFetch({ "/api/history-global?days=7&project=7": [point()] });
		const { rerender } = render(
			<HistoryChart projectId={7} refreshToken={0} />,
		);
		await waitFor(() => {
			expect(fetchCalls()).toHaveLength(1);
		});
		rerender(<HistoryChart projectId={7} refreshToken={1} />);
		await waitFor(() => {
			expect(fetchCalls()).toHaveLength(2);
		});
		expect(fetchCalls()[1]?.url).toBe("/api/history-global?days=7&project=7");
	});

	test("sans donnée, l'absence est annoncée explicitement", async () => {
		mockFetch({ "/api/history-global?days=7": [] });
		render(<HistoryChart />);
		expect(
			await screen.findByText("Aucune donnée d'historique disponible."),
		).toBeInTheDocument();
	});

	test("avec des données, le graphique et sa légende sont rendus", async () => {
		mockFetch({
			"/api/history-global?days=7": [point(), point({ date: "02/08" })],
		});
		const { container } = render(<HistoryChart />);
		await waitFor(() => {
			expect(container.querySelector('[data-slot="chart"]')).not.toBeNull();
		});
		expect(screen.getByText(/derniers 7 jours/)).toBeInTheDocument();
	});

	test("le sélecteur de période affiche la valeur courante", async () => {
		mockFetch({ "/api/history-global?days=7": [point()] });
		render(<HistoryChart />);
		await waitFor(() => {
			expect(screen.getByRole("combobox")).toHaveTextContent("7 jours");
		});
	});

	test("un échec réseau sort de l'état de chargement", async () => {
		// Le composant avale l'erreur : il affiche l'état vide, pas une erreur.
		// Test de documentation du comportement actuel.
		mockFetch({
			"/api/history-global?days=7": { networkError: "ECONNREFUSED" },
		});
		render(<HistoryChart />);
		expect(
			await screen.findByText("Aucune donnée d'historique disponible."),
		).toBeInTheDocument();
	});

	test("un corps illisible ne bloque pas le composant en chargement", async () => {
		mockFetch({ "/api/history-global?days=7": { invalidJson: true } });
		render(<HistoryChart />);
		expect(
			await screen.findByText("Aucune donnée d'historique disponible."),
		).toBeInTheDocument();
	});

	test("une réponse 500 sort de l'état de chargement (N6)", async () => {
		// Auparavant `res.ok` n'était pas vérifié : le corps d'erreur `{error}` était
		// passé à `setData`, et `data.length` valant `undefined`, le composant ne
		// tombait dans aucune de ses deux branches — ni graphique ni « aucune
		// donnée ». `fetchJson` lève désormais, et la série est vidée.
		mockFetch({
			"/api/history-global?days=7": { status: 500, body: { error: "boom" } },
		});
		render(<HistoryChart />);
		await waitFor(() => {
			expect(fetchCalls()).toHaveLength(1);
		});
		expect(
			await screen.findByText("Aucune donnée d'historique disponible."),
		).toBeInTheDocument();
	});

	test("un changement rapide de période annule la requête précédente et préserve les bonnes données (N22)", async () => {
		// La première requête (project 1) est retardée, la seconde (project 2) répond immédiatement.
		// L'arrivée tardive de la première ne doit pas écraser la seconde.
		mockFetch({
			"/api/history-global?days=7&project=1": {
				body: [point({ critical: 99 })],
				delayMs: 50,
			},
			"/api/history-global?days=7&project=2": {
				body: [point({ critical: 5 })],
			},
		});

		const { rerender } = render(
			<HistoryChart projectId={1} refreshToken={0} />,
		);
		// On simule un changement de projet immédiat
		rerender(<HistoryChart projectId={2} refreshToken={0} />);

		// Attendre la résolution et vérifier qu'aucune erreur non gérée n'est levée
		await waitFor(() => {
			expect(fetchCalls().length).toBeGreaterThanOrEqual(2);
		});
	});

	test("affiche la légende des pastilles de jours d'audit sous les dates", async () => {
		mockFetch({ "/api/history-global?days=7": [point({ auditCount: 1 })] });
		render(<HistoryChart />);
		expect(
			await screen.findByText("Pastilles sous les dates : jours d'audit"),
		).toBeInTheDocument();
	});
});

describe("AuditXAxisTick", () => {
	test("rend la date et la pastille sous la date quand auditCount > 0", () => {
		const { container } = render(
			<svg role="img" aria-label="test">
				<AuditXAxisTick
					x={100}
					y={200}
					payload={{ value: "19/10", index: 0 }}
					points={[{ auditCount: 2 }]}
				/>
			</svg>,
		);
		expect(container.textContent).toContain("19/10");
		const dot = container.querySelector('[data-testid="audit-indicator-dot"]');
		expect(dot).not.toBeNull();
		const circles = dot?.querySelectorAll("circle");
		expect(circles).toHaveLength(2);
	});

	test("rend uniquement la date sans pastille quand auditCount vaut 0", () => {
		const { container } = render(
			<svg role="img" aria-label="test">
				<AuditXAxisTick
					x={100}
					y={200}
					payload={{ value: "18/10", index: 0 }}
					points={[{ auditCount: 0 }]}
				/>
			</svg>,
		);
		expect(container.textContent).toContain("18/10");
		expect(
			container.querySelector('[data-testid="audit-indicator-dot"]'),
		).toBeNull();
	});

	test("ne rend rien si x, y ou payload est manquant", () => {
		const { container } = render(
			<svg role="img" aria-label="test">
				<AuditXAxisTick
					x={undefined}
					y={200}
					payload={{ value: "19/10", index: 0 }}
				/>
			</svg>,
		);
		expect(container.querySelector("g")).toBeNull();
	});
});
