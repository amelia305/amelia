<script lang="ts">
  import { enhance } from '$app/forms';
  import { invalidate } from '$app/navigation';
  import type { PageData } from './$types';
  import { z } from 'zod';

  const { data }: { data: PageData } = $props();

  // ─── Create panel state ───────────────────────────────────────────────────

  let showCreatePanel = $state(false);
  let creating = $state(false);
  let createResult = $state<{ invitation: { ok: boolean; email: string } } | null>(null);
  let createError = $state<string | null>(null);

  const CreateResultSchema = z.object({
    success: z.boolean(),
    invitation: z.object({ ok: z.boolean(), email: z.string() }),
  });
</script>

<div class="space-y-6">
  <div class="flex items-center justify-between">
    <h1 class="text-2xl font-bold text-slate-800">Cartera de empresas</h1>
    <button
      type="button"
      onclick={() => { showCreatePanel = !showCreatePanel; createResult = null; }}
      class="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
      aria-expanded={showCreatePanel}
      aria-controls="create-empresa-panel"
    >
      <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        <path fill-rule="evenodd" d="M10 3a1 1 0 011 1v5h5a1 1 0 110 2h-5v5a1 1 0 11-2 0v-5H4a1 1 0 110-2h5V4a1 1 0 011-1z" clip-rule="evenodd" />
      </svg>
      Nueva empresa
    </button>
  </div>

  <!-- Create panel -->
  {#if showCreatePanel}
    <div
      id="create-empresa-panel"
      class="rounded-lg border border-slate-200 bg-white p-6 shadow-sm"
      role="region"
      aria-label="Crear nueva empresa"
    >
      <h2 class="mb-4 text-base font-semibold text-slate-800">Nueva empresa</h2>
      <form
        method="POST"
        action="?/create"
        use:enhance={({ formElement }) => {
          creating = true;
          createResult = null;
          createError = null;
          return async ({ result }) => {
            creating = false;
            if (result.type === 'success' && result.data) {
              const parsed = CreateResultSchema.safeParse(result.data);
              if (parsed.success) {
                createResult = { invitation: parsed.data.invitation };
                showCreatePanel = false;
                formElement.reset();
                await invalidate('app:empresas');
              }
            } else if (result.type === 'failure') {
              const msg = (result.data as Record<string, unknown> | undefined)?.message;
              createError = typeof msg === 'string' ? msg : 'No se pudo crear la empresa. Intentá de nuevo.';
            }
          };
        }}
        class="space-y-4"
      >
        <div>
          <label for="empresa-name" class="block text-sm font-medium text-slate-700">
            Nombre de la empresa <span class="text-red-500" aria-hidden="true">*</span>
          </label>
          <input
            id="empresa-name"
            name="name"
            type="text"
            required
            autocomplete="organization"
            class="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            placeholder="Ej. Acme S.A."
          />
        </div>
        <div>
          <label for="empresa-admin-email" class="block text-sm font-medium text-slate-700">
            Correo del administrador <span class="text-red-500" aria-hidden="true">*</span>
          </label>
          <input
            id="empresa-admin-email"
            name="adminEmail"
            type="email"
            required
            autocomplete="email"
            class="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            placeholder="admin@empresa.com"
          />
        </div>
        {#if createError !== null}
          <div
            class="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-4"
            role="alert"
            aria-live="assertive"
          >
            <svg xmlns="http://www.w3.org/2000/svg" class="mt-0.5 h-5 w-5 shrink-0 text-red-500" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clip-rule="evenodd" />
            </svg>
            <p class="flex-1 text-sm text-red-700">{createError}</p>
            <button
              type="button"
              onclick={() => { createError = null; }}
              class="ml-auto shrink-0 rounded p-1 text-red-600 hover:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-500"
              aria-label="Cerrar error"
              tabindex="0"
            >
              <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path fill-rule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clip-rule="evenodd" />
              </svg>
            </button>
          </div>
        {/if}
        <div class="flex items-center gap-3">
          <button
            type="submit"
            disabled={creating}
            class="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-60"
            aria-busy={creating}
          >
            {#if creating}
              <svg class="h-4 w-4 animate-spin" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
              </svg>
              Creando…
            {:else}
              Crear empresa
            {/if}
          </button>
          <button
            type="button"
            onclick={() => { showCreatePanel = false; }}
            class="rounded-md px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-400 focus:ring-offset-2"
            tabindex="0"
          >
            Cancelar
          </button>
        </div>
      </form>
    </div>
  {/if}

  <!-- Result banner -->
  {#if createResult !== null}
    {#if createResult.invitation.ok}
      <div
        class="flex items-start gap-3 rounded-lg border border-green-200 bg-green-50 p-4"
        role="status"
        aria-live="polite"
      >
        <svg xmlns="http://www.w3.org/2000/svg" class="mt-0.5 h-5 w-5 shrink-0 text-green-500" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clip-rule="evenodd" />
        </svg>
        <div>
          <p class="text-sm font-medium text-green-800">Empresa creada correctamente</p>
          <p class="mt-0.5 text-sm text-green-700">
            Invitación enviada a <span class="font-medium">{createResult.invitation.email}</span>.
          </p>
        </div>
        <button
          type="button"
          onclick={() => { createResult = null; }}
          class="ml-auto shrink-0 rounded p-1 text-green-600 hover:bg-green-100 focus:outline-none focus:ring-2 focus:ring-green-500"
          aria-label="Cerrar notificación"
          tabindex="0"
        >
          <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path fill-rule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clip-rule="evenodd" />
          </svg>
        </button>
      </div>
    {:else}
      <div
        class="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4"
        role="alert"
        aria-live="assertive"
      >
        <svg xmlns="http://www.w3.org/2000/svg" class="mt-0.5 h-5 w-5 shrink-0 text-amber-500" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path fill-rule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clip-rule="evenodd" />
        </svg>
        <div>
          <p class="text-sm font-medium text-amber-800">Empresa creada, pero el correo falló</p>
          <p class="mt-0.5 text-sm text-amber-700">
            No se pudo enviar la invitación a <span class="font-medium">{createResult.invitation.email}</span>.
            Usá <strong>Reenviar</strong> cuando esté disponible.
          </p>
        </div>
        <button
          type="button"
          onclick={() => { createResult = null; }}
          class="ml-auto shrink-0 rounded p-1 text-amber-600 hover:bg-amber-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
          aria-label="Cerrar notificación"
          tabindex="0"
        >
          <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path fill-rule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clip-rule="evenodd" />
          </svg>
        </button>
      </div>
    {/if}
  {/if}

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
                  <div class="flex items-center gap-2">
                    <a
                      href="/empresas/{row.id}"
                      class="hover:text-blue-700 hover:underline focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-1 rounded"
                    >
                      {row.name}
                    </a>
                    {#if row.adminStatus === 'pending'}
                      <span
                        class="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700"
                        title="Invitación de administrador pendiente"
                      >
                        Admin pendiente
                      </span>
                    {/if}
                  </div>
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
