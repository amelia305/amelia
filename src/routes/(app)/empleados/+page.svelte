<script lang="ts">
  import { enhance } from '$app/forms';
  import { invalidate } from '$app/navigation';
  import { page } from '$app/state';
  import { z } from 'zod';
  import type { PageData, ActionData } from './$types';
  import type { Role, CsvIngestResult } from '$lib/types';
  import type { EmployeeRow } from '$lib/server/employees';
  import SkeletonRow from '$lib/components/SkeletonRow.svelte';

  const InvitationResultSchema = z.object({
    invitation: z.object({ ok: z.boolean(), email: z.string() }),
  });

  const CsvResultSchema = z.object({
    results: z.array(
      z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('created'), employeeId: z.string(), row: z.number() }),
        z.object({
          kind: z.literal('skipped'),
          reason: z.enum(['duplicate_cedula', 'invalid_role', 'invalid_email', 'parse_error']),
          row: z.number(),
        }),
      ])
    ),
  });

  const BulkResendResultSchema = z.object({
    outcomes: z.array(
      z.object({
        employeeId: z.string(),
        outcome: z.enum(['sent', 'failed', 'ineligible']),
      })
    ),
  });

  const SKIP_REASON_LABELS: Record<
    'duplicate_cedula' | 'invalid_role' | 'invalid_email' | 'parse_error',
    string
  > = {
    duplicate_cedula: 'Cédula duplicada',
    invalid_role: 'Rol inválido',
    invalid_email: 'Correo inválido',
    parse_error: 'Error de formato',
  };

  const { data, form }: { data: PageData; form: ActionData } = $props();

  const ROLE_LABELS: Record<Role, string> = {
    executive: 'Alta Dirección',
    middleManagement: 'Mandos Medios',
    operational: 'Operativos',
  };

  const ROLES: Role[] = ['executive', 'middleManagement', 'operational'];

  let showForm = $state(false);
  let submitting = $state(false);
  let invitationToast = $state<{ ok: boolean; email: string } | null>(null);

  let showCsvPanel = $state(false);
  let csvResults = $state<CsvIngestResult[] | null>(null);
  let csvSubmitting = $state(false);

  // Bulk resend state
  let selectedIds = $state(new Set<string>());
  let bulkSubmitting = $state(false);
  let bulkOutcomes = $state<Array<{ employeeId: string; outcome: 'sent' | 'failed' | 'ineligible' }> | null>(null);

  const invitationMessage = $derived(
    invitationToast
      ? invitationToast.ok
        ? `Invitación enviada a ${invitationToast.email}`
        : 'Empleado creado, pero el correo no se pudo enviar — usá Reenviar.'
      : null
  );

  const showArchived = $derived(page.url.searchParams.get('showArchived') === '1');
  const archivedToggleHref = $derived(showArchived ? '/empleados' : '/empleados?showArchived=1');
  const archivedToggleLabel = $derived(showArchived ? 'Ocultar archivados' : 'Mostrar archivados');

  // Eligibility predicate: must not be archived, must not have completed assessment,
  // must not have been excluded. Matches the server-side gate in bulkResendInvitations.
  function isEligible(emp: EmployeeRow): boolean {
    return !emp.archived && !emp.latestAssessmentId && !emp.latestExcludedReason;
  }

  interface EmployeeStatus {
    label: string;
    pill: string | null;
    token: string | null;
    ineligibleReason: string | null;
  }

  function statusFor(emp: EmployeeRow): EmployeeStatus {
    if (emp.archived) {
      return {
        label: 'Archivado',
        pill: 'bg-slate-100 text-slate-500 border-slate-200',
        token: null,
        ineligibleReason: 'No elegible: archivado',
      };
    }
    if (emp.latestAssessmentId) {
      return {
        label: 'Completado',
        pill: 'bg-green-50 text-green-700 border-green-200',
        token: null,
        ineligibleReason: 'No elegible: ya completó la evaluación',
      };
    }
    if (emp.latestExcludedReason) {
      return {
        label: 'Excluido',
        pill: 'bg-slate-100 text-slate-500 border-slate-200',
        token: null,
        ineligibleReason: 'No elegible: excluido de la evaluación',
      };
    }
    if (emp.activeToken) {
      return {
        label: 'Pendiente',
        pill: 'bg-slate-50 text-slate-600 border-slate-200',
        token: emp.activeToken,
        ineligibleReason: null,
      };
    }
    return { label: 'Sin token', pill: null, token: null, ineligibleReason: null };
  }

  function toggleRow(id: string): void {
    if (selectedIds.has(id)) {
      selectedIds = new Set([...selectedIds].filter((x) => x !== id));
    } else {
      selectedIds = new Set([...selectedIds, id]);
    }
  }

  function toggleAll(employees: EmployeeRow[]): void {
    const eligible = employees.filter(isEligible).map((e) => e.id);
    const allSelected = eligible.every((id) => selectedIds.has(id));
    if (allSelected) {
      selectedIds = new Set([...selectedIds].filter((id) => !eligible.includes(id)));
    } else {
      selectedIds = new Set([...selectedIds, ...eligible]);
    }
  }
</script>

<svelte:head>
  <title>Empleados — DSME-Corp</title>
</svelte:head>

<div class="space-y-6">
  <!-- Invitation toast -->
  {#if invitationMessage !== null}
    <div
      role="status"
      aria-live="polite"
      class="flex items-center justify-between gap-4 rounded-lg border px-4 py-3 text-sm
             {invitationToast?.ok
               ? 'bg-green-50 border-green-200 text-green-800'
               : 'bg-amber-50 border-amber-200 text-amber-800'}"
    >
      <span>{invitationMessage}</span>
      <button
        type="button"
        onclick={() => (invitationToast = null)}
        onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') invitationToast = null; }}
        tabindex="0"
        aria-label="Cerrar notificación"
        class="ml-2 shrink-0 text-current opacity-60 hover:opacity-100 focus:outline-none"
      >
        ✕
      </button>
    </div>
  {/if}

  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
    <div>
      <h1 class="text-3xl font-bold text-[#003366]">Empleados</h1>
      <p class="text-slate-500 mt-1">Gestione los empleados y sus tokens de evaluación.</p>
    </div>
    <div class="flex items-center gap-2">
      <button
        onclick={() => (showCsvPanel = !showCsvPanel)}
        onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') showCsvPanel = !showCsvPanel; }}
        tabindex="0"
        class="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#003366] text-[#003366]
               bg-white text-sm font-semibold hover:bg-slate-50 focus:outline-none focus:ring-2
               focus:ring-offset-2 focus:ring-[#003366] transition-colors"
        aria-label="Cargar CSV"
        aria-expanded={showCsvPanel}
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
          fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"
          stroke-linejoin="round" aria-hidden="true">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
          <polyline points="17 8 12 3 7 8"/>
          <line x1="12" y1="3" x2="12" y2="15"/>
        </svg>
        Cargar CSV
      </button>
      <button
        onclick={() => (showForm = !showForm)}
        onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') showForm = !showForm; }}
        tabindex="0"
        class="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#003366] text-white
               text-sm font-semibold hover:bg-[#002244] focus:outline-none focus:ring-2
               focus:ring-offset-2 focus:ring-[#003366] transition-colors"
        aria-label="Agregar empleado"
        aria-expanded={showForm}
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
          fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"
          stroke-linejoin="round" aria-hidden="true">
          <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
        </svg>
        Agregar empleado
      </button>
    </div>
  </div>

  <!-- Create employee form -->
  {#if showForm}
    <div class="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
      <h2 class="text-lg font-semibold text-slate-800 mb-4">Nuevo empleado</h2>

      {#if form && 'error' in form && form.error}
        <div role="alert" class="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
          {form.error}
        </div>
      {/if}

      <form
        method="POST"
        action="?/createEmployee"
        use:enhance={() => {
          submitting = true;
          return async ({ result, update }) => {
            submitting = false;
            if (result.type === 'success') {
              showForm = false;
              const parsed = InvitationResultSchema.safeParse(result.data);
              if (parsed.success) {
                invitationToast = parsed.data.invitation;
              }
              await invalidate('app:employees');
            } else {
              await update();
            }
          };
        }}
        class="grid grid-cols-1 sm:grid-cols-3 gap-4"
        novalidate
      >
        <div>
          <label for="name" class="block text-sm font-medium text-slate-700 mb-1">
            Nombre completo
          </label>
          <input
            id="name"
            name="name"
            type="text"
            required
            disabled={submitting}
            class="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm
                   focus:outline-none focus:ring-2 focus:ring-[#003366] focus:border-transparent
                   disabled:bg-slate-50"
          />
          {#if form && 'fieldErrors' in form && form.fieldErrors?.name}
            <p class="mt-1 text-xs text-red-600">{form.fieldErrors.name[0]}</p>
          {/if}
        </div>

        <div>
          <label for="email" class="block text-sm font-medium text-slate-700 mb-1">
            Correo electrónico
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            disabled={submitting}
            class="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm
                   focus:outline-none focus:ring-2 focus:ring-[#003366] focus:border-transparent
                   disabled:bg-slate-50"
          />
          {#if form && 'fieldErrors' in form && form.fieldErrors?.email}
            <p class="mt-1 text-xs text-red-600">{form.fieldErrors.email[0]}</p>
          {/if}
        </div>

        <div>
          <label for="role" class="block text-sm font-medium text-slate-700 mb-1">
            Rol
          </label>
          <select
            id="role"
            name="role"
            required
            disabled={submitting}
            class="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white
                   focus:outline-none focus:ring-2 focus:ring-[#003366] focus:border-transparent
                   disabled:bg-slate-50"
          >
            <option value="">Seleccionar…</option>
            {#each ROLES as r (r)}
              <option value={r}>{ROLE_LABELS[r]}</option>
            {/each}
          </select>
          {#if form && 'fieldErrors' in form && form.fieldErrors?.role}
            <p class="mt-1 text-xs text-red-600">{form.fieldErrors.role[0]}</p>
          {/if}
        </div>

        <div>
          <label for="nationalId" class="block text-sm font-medium text-slate-700 mb-1">
            Cédula / ID
          </label>
          <input
            id="nationalId"
            name="nationalId"
            type="text"
            required
            disabled={submitting}
            class="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm
                   focus:outline-none focus:ring-2 focus:ring-[#003366] focus:border-transparent
                   disabled:bg-slate-50"
          />
          {#if form && 'fieldErrors' in form && form.fieldErrors?.nationalId}
            <p class="mt-1 text-xs text-red-600">{form.fieldErrors.nationalId[0]}</p>
          {/if}
        </div>

        <div class="sm:col-span-3 flex gap-3 justify-end">
          <button
            type="button"
            onclick={() => (showForm = false)}
            class="px-4 py-2 rounded-lg border border-slate-300 text-sm text-slate-600
                   hover:bg-slate-50 transition-colors"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={submitting}
            class="px-4 py-2 rounded-lg bg-[#003366] text-white text-sm font-semibold
                   hover:bg-[#002244] disabled:opacity-50 transition-colors"
          >
            {submitting ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </form>
    </div>
  {/if}

  <!-- CSV upload panel -->
  {#if showCsvPanel}
    <div class="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
      <div class="flex items-center justify-between">
        <h2 class="text-lg font-semibold text-slate-800">Carga masiva por CSV</h2>
        <a
          href="/plantilla-empleados.csv"
          download
          class="text-sm text-[#003366] hover:underline focus:outline-none focus:ring-2 focus:ring-[#003366] rounded"
          aria-label="Descargar plantilla CSV"
        >
          Descargar plantilla
        </a>
      </div>

      <form
        method="POST"
        action="?/uploadCsv"
        enctype="multipart/form-data"
        use:enhance={() => {
          csvSubmitting = true;
          csvResults = null;
          return async ({ result, update }) => {
            csvSubmitting = false;
            if (result.type === 'success') {
              const parsed = CsvResultSchema.safeParse(result.data);
              if (parsed.success) {
                csvResults = parsed.data.results;
              }
              await invalidate('app:employees');
            } else {
              await update();
            }
          };
        }}
        class="flex flex-col sm:flex-row items-start sm:items-end gap-4"
        novalidate
      >
        <div class="flex-1">
          <label for="csvFile" class="block text-sm font-medium text-slate-700 mb-1">
            Archivo CSV
          </label>
          <input
            id="csvFile"
            name="csvFile"
            type="file"
            accept=".csv"
            required
            disabled={csvSubmitting}
            tabindex="0"
            class="block w-full text-sm text-slate-600 file:mr-4 file:py-2 file:px-4
                   file:rounded-lg file:border-0 file:text-sm file:font-semibold
                   file:bg-slate-100 file:text-slate-700 hover:file:bg-slate-200
                   disabled:opacity-50"
            aria-label="Seleccionar archivo CSV para carga masiva"
          />
        </div>
        <button
          type="submit"
          disabled={csvSubmitting}
          tabindex="0"
          class="px-4 py-2 rounded-lg bg-[#003366] text-white text-sm font-semibold
                 hover:bg-[#002244] disabled:opacity-50 transition-colors"
        >
          {csvSubmitting ? 'Procesando…' : 'Cargar'}
        </button>
      </form>

      {#if csvResults !== null}
        {@const created = csvResults.filter((r) => r.kind === 'created')}
        {@const skipped = csvResults.filter((r) => r.kind === 'skipped')}
        <div class="space-y-3 pt-2">
          <p class="text-sm font-medium text-slate-700">
            Resultado: <span class="text-green-700">{created.length} creados</span>,
            <span class="text-amber-700">{skipped.length} omitidos</span>
          </p>

          {#if created.length > 0}
            <div>
              <p class="text-xs font-semibold uppercase text-slate-500 mb-1">Creados</p>
              <div class="overflow-x-auto rounded-lg border border-slate-200">
                <table class="w-full text-sm text-left">
                  <thead class="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                    <tr>
                      <th class="px-3 py-2 font-semibold">Fila</th>
                      <th class="px-3 py-2 font-semibold">ID Empleado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each created as r (r.row)}
                      {#if r.kind === 'created'}
                        <tr class="border-t border-slate-100">
                          <td class="px-3 py-2 text-slate-500">{r.row}</td>
                          <td class="px-3 py-2 font-mono text-xs text-slate-700">{r.employeeId}</td>
                        </tr>
                      {/if}
                    {/each}
                  </tbody>
                </table>
              </div>
            </div>
          {/if}

          {#if skipped.length > 0}
            <div>
              <p class="text-xs font-semibold uppercase text-slate-500 mb-1">Omitidos</p>
              <div class="overflow-x-auto rounded-lg border border-slate-200">
                <table class="w-full text-sm text-left">
                  <thead class="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                    <tr>
                      <th class="px-3 py-2 font-semibold">Fila</th>
                      <th class="px-3 py-2 font-semibold">Motivo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each skipped as r (r.row)}
                      {#if r.kind === 'skipped'}
                        <tr class="border-t border-slate-100">
                          <td class="px-3 py-2 text-slate-500">{r.row}</td>
                          <td class="px-3 py-2 text-amber-700">{SKIP_REASON_LABELS[r.reason]}</td>
                        </tr>
                      {/if}
                    {/each}
                  </tbody>
                </table>
              </div>
            </div>
          {/if}
        </div>
      {/if}
    </div>
  {/if}

  <!-- Employee list -->
  {#await data.employees}
    <!-- Skeleton pending state -->
    <div class="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
      <div class="overflow-x-auto">
        <table class="w-full text-sm text-left">
          <thead class="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
            <tr>
              <th class="px-4 py-3 w-10"></th>
              <th class="px-4 py-3 font-semibold">Nombre</th>
              <th class="px-4 py-3 font-semibold">Correo</th>
              <th class="px-4 py-3 font-semibold">Rol</th>
              <th class="px-4 py-3 font-semibold">Estado</th>
              <th class="px-4 py-3 font-semibold sr-only">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {#each [1, 2, 3, 4, 5] as i (i)}
              <tr class="border-t border-slate-100">
                <SkeletonRow cols={6} />
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </div>
  {:then employees}
    {#if employees.length === 0}
      <div class="bg-white rounded-2xl border border-slate-200 shadow-sm p-12 text-center space-y-2">
        <p class="text-slate-500 text-sm">No hay empleados registrados. Agregue el primero.</p>
        <a
          href={archivedToggleHref}
          class="inline-block text-xs text-slate-400 hover:text-slate-600 hover:underline"
        >
          {archivedToggleLabel}
        </a>
      </div>
    {:else}
      {@const eligibleIds = employees.filter(isEligible).map((e) => e.id)}
      {@const allEligibleSelected = eligibleIds.length > 0 && eligibleIds.every((id) => selectedIds.has(id))}

      <div class="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
        <!-- Table toolbar: count + archived toggle, or selection actions -->
        <div
          class="flex items-center justify-between gap-4 px-4 py-2.5 border-b border-slate-200
                 {selectedIds.size > 0 ? 'bg-[#003366]/[0.04]' : ''}"
        >
          {#if selectedIds.size > 0}
            <div class="flex items-center gap-3">
              <p class="text-sm font-medium text-[#003366]">
                {selectedIds.size} {selectedIds.size === 1 ? 'seleccionado' : 'seleccionados'}
              </p>
              <button
                type="button"
                onclick={() => (selectedIds = new Set())}
                onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') selectedIds = new Set(); }}
                tabindex="0"
                aria-label="Cancelar selección"
                class="text-xs font-medium text-slate-500 px-2 py-1 rounded-md hover:bg-slate-100
                       hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#003366] transition-colors"
              >
                Cancelar
              </button>
            </div>
            <form
              method="POST"
              action="?/bulkResend"
              use:enhance={() => {
                bulkSubmitting = true;
                bulkOutcomes = null;
                return async ({ result }) => {
                  bulkSubmitting = false;
                  if (result.type === 'success') {
                    const parsed = BulkResendResultSchema.safeParse(result.data);
                    if (parsed.success) {
                      bulkOutcomes = parsed.data.outcomes;
                    }
                    selectedIds = new Set();
                    await invalidate('app:employees');
                  }
                };
              }}
            >
              {#each [...selectedIds] as id (id)}
                <input type="hidden" name="employeeIds" value={id} />
              {/each}
              <button
                type="submit"
                disabled={bulkSubmitting}
                tabindex="0"
                aria-label="Reenviar invitación a los empleados seleccionados"
                class="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#003366] text-white
                       text-sm font-semibold hover:bg-[#002244] disabled:opacity-40 disabled:cursor-not-allowed
                       focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#003366] transition-colors"
              >
                {bulkSubmitting ? 'Enviando…' : `Reenviar invitación (${selectedIds.size})`}
              </button>
            </form>
          {:else}
            <p class="text-sm text-slate-500">
              {employees.length} {employees.length === 1 ? 'empleado' : 'empleados'}
            </p>
            <a
              href={archivedToggleHref}
              class="text-xs text-slate-500 hover:text-slate-700 hover:underline focus:outline-none
                     focus:ring-2 focus:ring-[#003366] rounded"
            >
              {archivedToggleLabel}
            </a>
          {/if}
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-sm text-left">
            <thead class="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th class="px-4 py-3 w-10">
                  <input
                    type="checkbox"
                    checked={allEligibleSelected}
                    indeterminate={selectedIds.size > 0 && !allEligibleSelected}
                    onchange={() => toggleAll(employees)}
                    aria-label="Seleccionar todos los elegibles"
                    tabindex="0"
                    class="size-4 accent-[#003366] cursor-pointer align-middle"
                  />
                </th>
                <th class="px-4 py-3 font-semibold">Nombre</th>
                <th class="px-4 py-3 font-semibold">Correo</th>
                <th class="px-4 py-3 font-semibold">Rol</th>
                <th class="px-4 py-3 font-semibold">Estado</th>
                <th class="px-4 py-3 font-semibold sr-only">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {#each employees as emp (emp.id)}
                {@const status = statusFor(emp)}
                <tr class="border-t border-slate-100 hover:bg-slate-50 transition-colors
                           {emp.archived ? 'opacity-50' : ''}">
                  <td class="px-4 py-3">
                    {#if isEligible(emp)}
                      <input
                        type="checkbox"
                        checked={selectedIds.has(emp.id)}
                        onchange={() => toggleRow(emp.id)}
                        aria-label="Seleccionar {emp.name}"
                        tabindex="0"
                        class="size-4 accent-[#003366] cursor-pointer align-middle"
                      />
                    {:else}
                      <input
                        type="checkbox"
                        disabled
                        title={status.ineligibleReason}
                        aria-label="{emp.name}: {status.ineligibleReason}"
                        class="size-4 accent-[#003366] opacity-40 cursor-not-allowed align-middle"
                      />
                    {/if}
                  </td>
                  <td class="px-4 py-3 font-medium text-slate-800">
                    <a
                      href="/empleados/{emp.id}"
                      class="hover:text-[#003366] hover:underline"
                      aria-label="Ver detalle de {emp.name}"
                    >
                      {emp.name}
                    </a>
                  </td>
                  <td class="px-4 py-3 text-slate-500">{emp.email}</td>
                  <td class="px-4 py-3 text-slate-600">{ROLE_LABELS[emp.role]}</td>
                  <td class="px-4 py-3">
                    <div class="flex items-center gap-2">
                      {#if status.pill !== null}
                        <span class="inline-block text-xs font-medium border px-2 py-0.5 rounded-full {status.pill}">
                          {status.label}
                        </span>
                      {:else}
                        <span class="text-slate-400 text-xs">{status.label}</span>
                      {/if}
                      {#if status.token !== null}
                        <span class="inline-block text-xs bg-slate-100 text-slate-600
                                     border border-slate-200 px-2 py-0.5 rounded font-mono">
                          {status.token.slice(0, 8)}…
                        </span>
                      {/if}
                    </div>
                  </td>
                  <td class="px-4 py-3 text-right">
                    <div class="flex items-center justify-end gap-1">
                      <a
                        href="/empleados/{emp.id}"
                        class="text-xs font-medium text-[#003366] px-2 py-1 rounded-md
                               hover:bg-slate-100 focus:outline-none focus:ring-2
                               focus:ring-[#003366] transition-colors"
                        aria-label="Gestionar tokens de {emp.name}"
                      >
                        Gestionar
                      </a>
                      {#if !emp.archived}
                        <form
                          method="POST"
                          action="?/archiveEmployee"
                          use:enhance={() => async ({ result, update }) => {
                            if (result.type === 'success') await invalidate('app:employees');
                            else await update();
                          }}
                        >
                          <input type="hidden" name="employeeId" value={emp.id} />
                          <button
                            type="submit"
                            class="text-xs font-medium text-red-600 px-2 py-1 rounded-md
                                   hover:bg-red-50 focus:outline-none focus:ring-2
                                   focus:ring-red-500 transition-colors"
                            aria-label="Archivar {emp.name}"
                            onclick={(e) => {
                              if (!confirm(`¿Archivar a ${emp.name}? Esta acción puede deshacerse contactando al soporte.`)) {
                                e.preventDefault();
                              }
                            }}
                            onkeydown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                if (!confirm(`¿Archivar a ${emp.name}?`)) e.preventDefault();
                              }
                            }}
                            tabindex="0"
                          >
                            Archivar
                          </button>
                        </form>
                      {/if}
                    </div>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Bulk resend outcome ribbon -->
      {#if bulkOutcomes !== null}
        {@const sentOutcomes = bulkOutcomes.filter((o) => o.outcome === 'sent')}
        {@const failedOutcomes = bulkOutcomes.filter((o) => o.outcome === 'failed')}
        {@const ineligibleOutcomes = bulkOutcomes.filter((o) => o.outcome === 'ineligible')}
        <div
          role="status"
          aria-live="polite"
          class="rounded-xl border border-slate-200 bg-white shadow-sm p-4 space-y-3"
        >
          <div class="flex items-center justify-between">
            <p class="text-sm font-semibold text-slate-800">Resultado del reenvío masivo</p>
            <button
              type="button"
              onclick={() => (bulkOutcomes = null)}
              onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') bulkOutcomes = null; }}
              tabindex="0"
              aria-label="Cerrar resultado"
              class="text-slate-400 hover:text-slate-600 focus:outline-none"
            >
              ✕
            </button>
          </div>

          {#if sentOutcomes.length > 0}
            <div>
              <p class="text-xs font-semibold uppercase text-green-700 mb-1">
                Enviados ({sentOutcomes.length})
              </p>
              <div class="flex flex-wrap gap-1">
                {#each sentOutcomes as o (o.employeeId)}
                  {@const emp = employees.find((e) => e.id === o.employeeId)}
                  <span class="inline-block text-xs bg-green-50 text-green-800 border border-green-200 px-2 py-0.5 rounded">
                    {emp?.name ?? o.employeeId}
                  </span>
                {/each}
              </div>
            </div>
          {/if}

          {#if failedOutcomes.length > 0}
            <div>
              <p class="text-xs font-semibold uppercase text-amber-700 mb-1">
                Fallidos ({failedOutcomes.length})
              </p>
              <div class="flex flex-wrap gap-1">
                {#each failedOutcomes as o (o.employeeId)}
                  {@const emp = employees.find((e) => e.id === o.employeeId)}
                  <span class="inline-block text-xs bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded">
                    {emp?.name ?? o.employeeId}
                  </span>
                {/each}
              </div>
            </div>
          {/if}

          {#if ineligibleOutcomes.length > 0}
            <div>
              <p class="text-xs font-semibold uppercase text-slate-500 mb-1">
                No elegibles ({ineligibleOutcomes.length})
              </p>
              <div class="flex flex-wrap gap-1">
                {#each ineligibleOutcomes as o (o.employeeId)}
                  {@const emp = employees.find((e) => e.id === o.employeeId)}
                  <span class="inline-block text-xs bg-slate-50 text-slate-600 border border-slate-200 px-2 py-0.5 rounded">
                    {emp?.name ?? o.employeeId}
                  </span>
                {/each}
              </div>
            </div>
          {/if}
        </div>
      {/if}
    {/if}
  {:catch}
    <p class="text-red-600 text-sm">Error al cargar empleados. Recargue la página.</p>
  {/await}
</div>
