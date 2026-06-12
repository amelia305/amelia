<script lang="ts">
  import type { PageData } from './$types';

  const { data }: { data: PageData } = $props();
</script>

<div class="space-y-6">
  <div class="flex items-center justify-between">
    <h1 class="text-2xl font-bold text-slate-800">Cartera de empresas</h1>
  </div>

  {#await data.portfolio}
    <!-- Skeleton rows while loading -->
    <div class="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
      <table class="min-w-full divide-y divide-slate-200" aria-label="Cargando cartera de empresas" aria-busy="true">
        <thead class="bg-slate-50">
          <tr>
            <th class="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">Empresa</th>
            <th class="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">Puntaje general</th>
            <th class="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">Tokens creados</th>
            <th class="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500">% Completado</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-200 bg-white">
          {#each { length: 3 } as _}
            <tr class="animate-pulse">
              <td class="px-6 py-4"><div class="h-4 w-40 rounded bg-slate-200"></div></td>
              <td class="px-6 py-4"><div class="h-4 w-16 rounded bg-slate-200"></div></td>
              <td class="px-6 py-4"><div class="h-4 w-12 rounded bg-slate-200"></div></td>
              <td class="px-6 py-4"><div class="h-4 w-16 rounded bg-slate-200"></div></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:then rows}
    {#if rows.length === 0}
      <div
        class="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white py-16 text-center"
        role="status"
        aria-label="Sin empresas asignadas"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          class="mb-4 h-10 w-10 text-slate-400"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width="1.5"
          aria-hidden="true"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M3.75 21h16.5M4.5 3h15M5.25 3v18m13.5-18v18M9 6.75h1.5m-1.5 3h1.5m-1.5 3h1.5m3-6H15m-1.5 3H15m-1.5 3H15M9 21v-3.375c0-.621.504-1.125 1.125-1.125h3.75c.621 0 1.125.504 1.125 1.125V21"
          />
        </svg>
        <p class="text-base font-medium text-slate-600">No hay empresas asignadas</p>
        <p class="mt-1 text-sm text-slate-400">Las empresas de tu cartera aparecerán aquí.</p>
      </div>
    {:else}
      <div class="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
        <table class="min-w-full divide-y divide-slate-200" aria-label="Cartera de empresas">
          <thead class="bg-slate-50">
            <tr>
              <th
                scope="col"
                class="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                Empresa
              </th>
              <th
                scope="col"
                class="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                Puntaje general
              </th>
              <th
                scope="col"
                class="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                Tokens creados
              </th>
              <th
                scope="col"
                class="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-500"
              >
                % Completado
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200 bg-white">
            {#each rows as row (row.id)}
              <tr class="hover:bg-slate-50 transition-colors">
                <td class="px-6 py-4 text-sm font-medium text-slate-900">
                  <a
                    href="/empresas/{row.id}"
                    class="hover:text-blue-700 hover:underline focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-1 rounded"
                  >
                    {row.name}
                  </a>
                </td>
                <td class="px-6 py-4 text-sm text-slate-700">
                  {row.weightedIsme !== null ? row.weightedIsme.toFixed(1) : '—'}
                </td>
                <td class="px-6 py-4 text-sm text-slate-700">
                  {row.tokensCreated}
                </td>
                <td class="px-6 py-4 text-sm text-slate-700">
                  {row.completionPct !== null ? `${row.completionPct}%` : '—'}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  {:catch err}
    <div
      class="rounded-lg border border-red-200 bg-red-50 p-6 text-center"
      role="alert"
      aria-label="Error al cargar la cartera"
    >
      <p class="text-sm font-medium text-red-700">
        No se pudo cargar la cartera de empresas. Por favor recarga la página.
      </p>
      {#if err instanceof Error}
        <p class="mt-1 text-xs text-red-500">{err.message}</p>
      {/if}
    </div>
  {/await}
</div>
