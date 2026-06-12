<script lang="ts">
  import type { PageData } from './$types';

  const { data }: { data: PageData } = $props();

  const ROLE_LABELS: Record<string, string> = {
    executive: 'Directivo',
    middleManagement: 'Mando Medio',
    operational: 'Operativo',
  };

  const PILLAR_KEYS = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'] as const;

  const completionPct = $derived.by(() => {
    const active = data.company.counters?.employeesActive ?? 0;
    const completed = data.company.counters?.employeesCompleted ?? 0;
    if (active === 0) return null;
    return Math.min(100, Math.round((completed / active) * 100));
  });
</script>

<div class="mx-auto max-w-5xl space-y-8 p-6">
  <!-- Header -->
  <div class="flex items-center gap-4">
    <a
      href="/empresas"
      class="text-sm text-blue-600 hover:underline"
      aria-label="Volver al portafolio"
    >
      ← Portafolio
    </a>
    <h1 class="text-2xl font-bold text-gray-900">{data.company.name}</h1>
  </div>

  <!-- Stat cards -->
  <div class="grid grid-cols-2 gap-4 sm:grid-cols-4">
    <div class="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
      <p class="text-xs font-medium uppercase tracking-wide text-gray-500">Puntaje general</p>
      <p class="mt-1 text-3xl font-semibold text-gray-900">
        {data.company.stats?.weightedIsme?.toFixed(1) ?? '—'}
      </p>
    </div>

    <div class="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
      <p class="text-xs font-medium uppercase tracking-wide text-gray-500">Empleados activos</p>
      <p class="mt-1 text-3xl font-semibold text-gray-900">
        {data.company.counters?.employeesActive ?? '—'}
      </p>
    </div>

    <div class="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
      <p class="text-xs font-medium uppercase tracking-wide text-gray-500">% Completado</p>
      <p class="mt-1 text-3xl font-semibold text-gray-900">
        {completionPct !== null ? `${completionPct}%` : '—'}
      </p>
    </div>

    <div class="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
      <p class="text-xs font-medium uppercase tracking-wide text-gray-500">Excluidos</p>
      <p class="mt-1 text-3xl font-semibold text-gray-900">{data.excludedCount}</p>
    </div>
  </div>

  <!-- Per-role averages table -->
  <section aria-label="Promedios por rol">
    <h2 class="mb-3 text-lg font-semibold text-gray-800">Promedios por rol</h2>
    {#if data.company.stats}
      <div class="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <table class="min-w-full divide-y divide-gray-200">
          <thead class="bg-gray-50">
            <tr>
              <th class="px-4 py-3 text-left text-xs font-medium uppercase tracking-wide text-gray-500">Rol</th>
              <th class="px-4 py-3 text-right text-xs font-medium uppercase tracking-wide text-gray-500">Puntaje promedio</th>
              <th class="px-4 py-3 text-right text-xs font-medium uppercase tracking-wide text-gray-500">Cantidad</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-100">
            {#each Object.entries(data.company.stats.byRole) as [roleKey, roleStats]}
              <tr class="hover:bg-gray-50">
                <td class="px-4 py-3 text-sm text-gray-900">{ROLE_LABELS[roleKey] ?? roleKey}</td>
                <td class="px-4 py-3 text-right text-sm text-gray-900">{roleStats.avgIsme.toFixed(1)}</td>
                <td class="px-4 py-3 text-right text-sm text-gray-900">{roleStats.count}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else}
      <p class="text-sm text-gray-500">Sin estadísticas disponibles.</p>
    {/if}
  </section>

  <!-- Pillar-averages strip -->
  <section aria-label="Promedios por pilar">
    <h2 class="mb-3 text-lg font-semibold text-gray-800">Promedios por pilar</h2>
    <div class="grid grid-cols-6 gap-2">
      {#each PILLAR_KEYS as pillar}
        <div class="rounded-lg border border-gray-200 bg-white p-3 text-center shadow-sm">
          <p class="text-xs font-medium uppercase tracking-wide text-gray-500">{pillar.toUpperCase()}</p>
          <p class="mt-1 text-xl font-semibold text-gray-900">
            {data.pillarAverages[pillar] !== null ? data.pillarAverages[pillar] : '—'}
          </p>
        </div>
      {/each}
    </div>
  </section>

  <!-- Anonymous assessments table -->
  <section aria-label="Evaluaciones anónimas">
    <h2 class="mb-3 text-lg font-semibold text-gray-800">Evaluaciones</h2>
    {#if data.rows.length === 0}
      <p class="text-sm text-gray-500">Sin evaluaciones registradas.</p>
    {:else}
      <div class="overflow-x-auto rounded-lg border border-gray-200 bg-white shadow-sm">
        <table class="min-w-full divide-y divide-gray-200">
          <thead class="bg-gray-50">
            <tr>
              <th class="px-4 py-3 text-left text-xs font-medium uppercase tracking-wide text-gray-500">Rol</th>
              <th class="px-4 py-3 text-right text-xs font-medium uppercase tracking-wide text-gray-500">ISME</th>
              {#each PILLAR_KEYS as pillar}
                <th class="px-4 py-3 text-right text-xs font-medium uppercase tracking-wide text-gray-500">{pillar.toUpperCase()}</th>
              {/each}
              <th class="px-4 py-3 text-right text-xs font-medium uppercase tracking-wide text-gray-500">Fecha</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-100">
            {#each data.rows as row}
              <tr class="hover:bg-gray-50">
                <td class="px-4 py-3 text-sm text-gray-900">{ROLE_LABELS[row.role] ?? row.role}</td>
                {#if row.excludedFromStats}
                  <td colspan="7" class="px-4 py-3">
                    <span class="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                      Excluido: antigüedad insuficiente
                    </span>
                  </td>
                  <td class="px-4 py-3 text-right text-sm text-gray-500">
                    {row.completedAt.toLocaleDateString('es-CO')}
                  </td>
                {:else}
                  <td class="px-4 py-3 text-right text-sm text-gray-900">
                    {row.isme?.toFixed(1) ?? '—'}
                  </td>
                  {#each PILLAR_KEYS as pillar}
                    <td class="px-4 py-3 text-right text-sm text-gray-900">
                      {row.scoresByPillar?.[pillar] ?? '—'}
                    </td>
                  {/each}
                  <td class="px-4 py-3 text-right text-sm text-gray-500">
                    {row.completedAt.toLocaleDateString('es-CO')}
                  </td>
                {/if}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>
</div>
