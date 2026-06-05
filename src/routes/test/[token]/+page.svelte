<script lang="ts">
  import { untrack } from 'svelte';
  import type { PageData } from './$types';
  import type { Answer, Question, Role } from '$lib/types';
  import { RoleSchema, isExcludedTenure } from '$lib/types';
  import { PILLAR_INTROS } from '$lib/instrument/seed';

  const { data } = $props<{ data: PageData }>();
  const questions = $derived(data.questions);
  const pillarNames = $derived(data.pillarNames);
  const partialAnswers = $derived(data.partialAnswers);
  const role: Role = untrack(() => RoleSchema.parse(data.role));

  type MessageKind = 'amelia' | 'user';

  interface ChatMessage {
    id: number;
    kind: MessageKind;
    html: string;
    pillarTag?: string;
  }

  interface CheckpointEntry {
    id: number;
    pillar: 1 | 2 | 3 | 4 | 5 | 6;
    pillarTag: string;
    introHtml: string;
  }

  type IntakeField = 'birthDate' | 'gender' | 'tenureMonths';

  interface IntakeEntry {
    id: number;
    field: IntakeField;
    promptHtml: string;
  }

  type ChatEntry =
    | { type: 'message'; entry: ChatMessage }
    | { type: 'checkpoint'; entry: CheckpointEntry }
    | { type: 'intake'; entry: IntakeEntry };

  const INTAKE_ORDER = ['birthDate', 'gender', 'tenureMonths'] as const;

  const TOTAL_QUESTIONS = questions.length;

  const SCALE_LABEL: Record<1 | 2 | 3 | 4 | 5, string> = {
    1: 'Totalmente en desacuerdo',
    2: 'En desacuerdo',
    3: 'Neutral',
    4: 'De acuerdo',
    5: 'Totalmente de acuerdo',
  };

  const SCALE_SELECTED_CLASS: Record<1 | 2 | 3 | 4 | 5, string> = {
    1: 'sel-1',
    2: 'sel-2',
    3: 'sel-3',
    4: 'sel-4',
    5: 'sel-5',
  };

  const SCALE_VALUES = [1, 2, 3, 4, 5] as const;
  type ScaleValue = 1 | 2 | 3 | 4 | 5;

  function isScaleValue(n: number): n is ScaleValue {
    return n >= 1 && n <= 5;
  }

  function pillarForIndex(index: number): 1 | 2 | 3 | 4 | 5 | 6 {
    return (Math.floor(index / 7) + 1) as 1 | 2 | 3 | 4 | 5 | 6;
  }

  function pillarNameForQuestion(question: Question): string {
    return pillarNames[question.pillar];
  }

  let nextEntryId = $state(0);
  let chatEntries = $state<ChatEntry[]>([]);
  let answers = $state<Answer[]>([...partialAnswers]);
  let currentIndex = $state(partialAnswers.length);
  let typingVisible = $state(false);
  let submitting = $state(false);
  // When non-null, a checkpoint is the active UI — digit keys are no-ops.
  let pendingCheckpointId = $state<number | null>(null);
  // Tracks the currently active intake input entry id (null when no intake input is pending).
  let activeIntakeEntryId = $state<number | null>(null);
  let intakePhaseComplete = $state(false);

  let chatWrapEl = $state<HTMLDivElement | null>(null);
  let submitFormEl = $state<HTMLFormElement | null>(null);
  let answersJson = $state('');

  // Birthdate select state: day → month → year (Spanish display order).
  // Year onchange is the trigger point — it validates and calls advanceIntakeField directly.
  let bdDay = $state('');
  let bdMonth = $state('');
  let bdYear = $state('');
  let bdError = $state('');

  // DOM refs for birthdate selects — used for auto-focus on sequential selection.
  let bdMonthEl = $state<HTMLSelectElement | null>(null);
  let bdYearEl = $state<HTMLSelectElement | null>(null);

  function trySubmitBirthdate(): void {
    if (!bdDay || !bdMonth || !bdYear) return;
    const d = parseInt(bdDay, 10);
    const m = parseInt(bdMonth, 10);
    const y = parseInt(bdYear, 10);
    // Validate: construct a Date and confirm it didn't overflow (e.g. Feb 30 → Mar 1).
    const candidate = new Date(y, m - 1, d);
    if (
      candidate.getFullYear() !== y ||
      candidate.getMonth() !== m - 1 ||
      candidate.getDate() !== d
    ) {
      // Invalid date (e.g. Feb 30) — show inline error, reset day so user must re-pick.
      bdError = 'Fecha inválida. Por favor elige un día correcto para ese mes.';
      bdDay = '';
      bdYear = '';
      return;
    }
    bdError = '';
    const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    // Reset selects before advancing so stale state won't re-trigger if intake re-renders.
    bdDay = '';
    bdMonth = '';
    bdYear = '';
    advanceIntakeField('birthDate', iso);
  }

  // Resolved intake: server value takes priority; fall back to sessionStorage buffer.
  // Read once during init (inside untrack) to avoid reactive loops.
  const resolvedIntake: Record<IntakeField, string | null> = untrack(() => {
    const fields = data.intakeFields as { birthDate: string | null; gender: string | null; tenureMonths: number | null };
    const result: Record<IntakeField, string | null> = {
      birthDate: null,
      gender: null,
      tenureMonths: null,
    };
    for (const field of INTAKE_ORDER) {
      const serverVal = fields[field];
      if (serverVal !== null && serverVal !== undefined) {
        result[field] = String(serverVal);
      } else {
        const stored = typeof sessionStorage !== 'undefined'
          ? sessionStorage.getItem(`intake_${data.tokenValue}_${field}`)
          : null;
        result[field] = stored ?? null;
      }
    }
    return result;
  });

  // Fields that still need to be collected (null in both server doc and sessionStorage).
  const pendingIntakeFields = $derived(
    INTAKE_ORDER.filter((f) => resolvedIntake[f] === null)
  );

  const progressPct = $derived(Math.round((answers.length / TOTAL_QUESTIONS) * 100));
  const currentQuestion = $derived(questions[currentIndex]);
  const allAnswered = $derived(currentIndex >= TOTAL_QUESTIONS);
  const checkpointActive = $derived(pendingCheckpointId !== null);
  const intakeInputActive = $derived(activeIntakeEntryId !== null);
  const inputDisabled = $derived(typingVisible || allAnswered || submitting || checkpointActive || intakeInputActive || !intakePhaseComplete);

  function pushMessage(kind: MessageKind, html: string, pillarTag?: string): void {
    chatEntries = [
      ...chatEntries,
      { type: 'message', entry: { id: nextEntryId++, kind, html, pillarTag } },
    ];
  }

  function pushCheckpoint(pillar: 1 | 2 | 3 | 4 | 5 | 6): void {
    const id = nextEntryId++;
    chatEntries = [
      ...chatEntries,
      {
        type: 'checkpoint',
        entry: {
          id,
          pillar,
          pillarTag: `Pilar ${pillar} · ${pillarNames[pillar]}`,
          introHtml: PILLAR_INTROS[role][pillar],
        },
      },
    ];
    pendingCheckpointId = id;
  }

  function scrollToBottom(): void {
    if (!chatWrapEl) return;
    setTimeout(() => {
      chatWrapEl?.scrollTo({ top: chatWrapEl.scrollHeight, behavior: 'smooth' });
    }, 50);
  }

  $effect(() => {
    void chatEntries.length;
    void typingVisible;
    scrollToBottom();
  });

  function advanceFromCheckpoint(): void {
    if (pendingCheckpointId === null) return;
    pendingCheckpointId = null;
    setTimeout(() => revealQuestion(currentIndex), 30);
  }

  function revealQuestion(index: number): void {
    const question = questions[index];
    if (!question) return;

    typingVisible = true;
    setTimeout(() => {
      typingVisible = false;
      pushMessage('amelia', question.text);
    }, 30);
  }

  function finishAssessment(finalAnswers: readonly Answer[]): void {
    typingVisible = true;
    setTimeout(() => {
      typingVisible = false;
      pushMessage('amelia', '¡Listo! Completaste todas las preguntas. <strong>Enviando tu evaluación…</strong>');
      submitting = true;
      answersJson = JSON.stringify(finalAnswers);
      setTimeout(() => submitFormEl?.requestSubmit(), 50);
    }, 30);
  }

  function saveProgressInBackground(completedPillar: 1 | 2 | 3 | 4 | 5 | 6, pillarAnswers: readonly Answer[]): void {
    const body = new FormData();
    body.set('payload', JSON.stringify({ kind: 'pillar', pillar: completedPillar, answers: pillarAnswers }));
    fetch('?/saveProgress', { method: 'POST', body }).catch(() => {
      console.log('saveProgress failed silently', completedPillar);
    });
  }

  function saveIntakeInBackground(intake: { birthDate: string; gender: string; tenureMonths: number }): void {
    const body = new FormData();
    body.set('payload', JSON.stringify({ kind: 'intake', ...intake }));
    fetch('?/saveProgress', { method: 'POST', body }).catch(() => {
      console.log('saveIntake failed silently');
    });
  }

  const INTAKE_PROMPTS: Record<IntakeField, string> = {
    birthDate: '¿Cuál es tu fecha de nacimiento?',
    gender: '¿Cuál es tu género?',
    tenureMonths: '¿Cuántos meses llevas trabajando en la empresa? (0 si estás empezando)',
  };

  const GENDER_LABELS: Record<string, string> = {
    male: 'Masculino',
    female: 'Femenino',
  };

  function pushIntakeQuestion(field: IntakeField): void {
    typingVisible = true;
    setTimeout(() => {
      typingVisible = false;
      const id = nextEntryId++;
      chatEntries = [
        ...chatEntries,
        {
          type: 'intake',
          entry: { id, field, promptHtml: INTAKE_PROMPTS[field] },
        },
      ];
      activeIntakeEntryId = id;
    }, 600);
  }

  function advanceIntakeField(field: IntakeField, value: string | number): void {
    // Write to sessionStorage immediately (crash safety).
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(`intake_${data.tokenValue}_${field}`, String(value));
    }
    // Update resolved intake so pendingIntakeFields recalculates correctly.
    resolvedIntake[field] = String(value);
    // Push user-bubble with human-readable value.
    const displayValue = field === 'gender' ? (GENDER_LABELS[String(value)] ?? String(value)) : String(value);
    pushMessage('user', displayValue);
    // Dismiss the active intake input.
    activeIntakeEntryId = null;

    const remaining = INTAKE_ORDER.filter((f) => resolvedIntake[f] === null);
    if (remaining.length > 0) {
      setTimeout(() => pushIntakeQuestion(remaining[0]), 300);
    } else {
      // All intake fields collected.
      const birthDate = resolvedIntake['birthDate']!;
      const gender = resolvedIntake['gender']!;
      const tenureMonths = parseInt(resolvedIntake['tenureMonths']!, 10);

      for (const f of INTAKE_ORDER) {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.removeItem(`intake_${data.tokenValue}_${f}`);
        }
      }

      // Excluded path: persist the intake (the server writes the excluded assessment
      // and completes the token), then navigate to the thank-you page ourselves via a
      // hard client navigation. We do NOT rely on the server's 303 being followed — a
      // background fetch silently swallows redirects, which is the bug this fixes.
      if (isExcludedTenure(tenureMonths)) {
        intakePhaseComplete = true;
        submitting = true;
        const body = new FormData();
        body.set('payload', JSON.stringify({ kind: 'intake', birthDate, gender, tenureMonths }));
        fetch('?/saveProgress', { method: 'POST', body })
          .catch(() => {
            /* navigate regardless; the server load guard re-enforces exclusion on arrival */
          })
          .finally(() => {
            window.location.href = '/test/thank-you?reason=excluded';
          });
        return;
      }

      // Eligible: fire-and-forget save, then proceed to the instrument.
      saveIntakeInBackground({ birthDate, gender, tenureMonths });

      intakePhaseComplete = true;

      // Proceed to pillar checkpoint / question resume.
      const resumeIndex = partialAnswers.length;
      const startingPillar = pillarForIndex(resumeIndex);
      const atPillarBoundary = resumeIndex % 7 === 0;

      if (atPillarBoundary) {
        setTimeout(() => pushCheckpoint(startingPillar), 300);
      } else {
        setTimeout(() => revealQuestion(resumeIndex), 300);
      }
    }
  }

  function recordAnswer(value: ScaleValue): void {
    if (inputDisabled) return;
    const question = currentQuestion;
    if (!question) return;

    pushMessage('user', `${value} — ${SCALE_LABEL[value]}`);
    const updatedAnswers = [...answers, { questionId: question.id, value }];
    answers = updatedAnswers;
    currentIndex += 1;

    if (updatedAnswers.length % 7 === 0 && updatedAnswers.length < 42) {
      // Save only the 7 answers for the just-completed pillar.
      const completedPillar = pillarForIndex(updatedAnswers.length - 1);
      const pillarStart = updatedAnswers.length - 7;
      const pillarAnswers = updatedAnswers.slice(pillarStart);
      saveProgressInBackground(completedPillar, pillarAnswers);
    }

    const nextQuestion = questions[currentIndex];
    if (nextQuestion !== undefined) {
      // If crossing into a new pillar, show checkpoint first.
      const justAnswered = questions[currentIndex - 1];
      if (justAnswered && nextQuestion.pillar !== justAnswered.pillar) {
        setTimeout(() => pushCheckpoint(nextQuestion.pillar as 1 | 2 | 3 | 4 | 5 | 6), 30);
      } else {
        setTimeout(() => revealQuestion(currentIndex), 30);
      }
    } else {
      setTimeout(() => finishAssessment(updatedAnswers), 30);
    }
  }

  function handleKeydown(e: KeyboardEvent): void {
    if (checkpointActive) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        advanceFromCheckpoint();
      }
      // Digit keys are no-ops while checkpoint is active.
      return;
    }
    if (inputDisabled) return;
    const parsed = parseInt(e.key, 10);
    if (isScaleValue(parsed)) {
      recordAnswer(parsed);
    }
  }

  function handleScaleButtonKeydown(e: KeyboardEvent, value: ScaleValue): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      recordAnswer(value);
    }
  }

  $effect(() => {
    untrack(() => {
      pushMessage(
        'amelia',
        'Hola, soy <strong>Amelia</strong>. Voy a hacerte una serie de preguntas. ' +
          'Responde con honestidad — no hay respuestas correctas o incorrectas.<br/><br/>' +
          '<em>Escala: 1 = Totalmente en desacuerdo → 5 = Totalmente de acuerdo</em>',
      );

      if (partialAnswers.length > 0) {
        pushMessage(
          'amelia',
          `Bienvenido/a de vuelta. Continuamos desde la pregunta ${partialAnswers.length + 1} de ${TOTAL_QUESTIONS}.`,
        );
      }

      // Intake phase: ask any fields not yet in the employee doc or sessionStorage buffer.
      // pendingIntakeFields is computed from resolvedIntake (server + sessionStorage).
      const pending = INTAKE_ORDER.filter((f) => resolvedIntake[f] === null);
      if (pending.length > 0) {
        // Intake questions will set intakePhaseComplete = true when done, which then
        // triggers the pillar checkpoint / resume logic inside advanceIntakeField.
        setTimeout(() => pushIntakeQuestion(pending[0]), 600);
        return;
      }

      // No intake needed — proceed directly to pillar checkpoint / question resume.
      intakePhaseComplete = true;

      // Resume logic:
      // - partialAnswers.length is a multiple of 7 → user is at the START of a new pillar.
      //   Show that pillar's checkpoint before any questions.
      // - partialAnswers.length is NOT a multiple of 7 → user is mid-pillar.
      //   Resume at next unanswered question without showing a checkpoint.
      const resumeIndex = partialAnswers.length;
      const startingPillar = pillarForIndex(resumeIndex);
      const atPillarBoundary = resumeIndex % 7 === 0;

      if (atPillarBoundary) {
        // Show checkpoint for the pillar we're about to enter (delay slightly after intro).
        setTimeout(() => pushCheckpoint(startingPillar), 600);
      } else {
        setTimeout(() => revealQuestion(resumeIndex), 600);
      }
    });
  });
</script>

<svelte:window onkeydown={handleKeydown} />

<form
  bind:this={submitFormEl}
  method="POST"
  action="?/submitTest"
  aria-hidden="true"
  style="display:none"
>
  <input type="hidden" name="answers" bind:value={answersJson} />
</form>

<svelte:head>
  <title>Evaluación · Amelia</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="" />
  <link
    href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap"
    rel="stylesheet"
  />
</svelte:head>

<header class="top-bar">
  <div class="top-bar-logo">
    <div class="logo-icon">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M13 3h-2v10h2V3zm4.83 2.17l-1.42 1.42A6.92 6.92 0 0 1 19 12a7 7 0 0 1-7 7A7 7 0 0 1 5 12c0-2.72 1.55-5.08 3.58-6.41L7.17 4.17A8.93 8.93 0 0 0 3 12a9 9 0 0 0 9 9 9 9 0 0 0 9-9 8.93 8.93 0 0 0-3.17-6.83z" />
      </svg>
    </div>
    <span class="logo-name">Amelia</span>
  </div>

  <div class="progress-wrap" aria-label="Progreso de la evaluación">
    <div
      class="progress-bar-outer"
      role="progressbar"
      aria-valuenow={progressPct}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div class="progress-bar-inner" style="width: {progressPct}%"></div>
    </div>
    <span class="progress-label">{answers.length}/{TOTAL_QUESTIONS}</span>
  </div>
</header>

<div class="chat-wrap" bind:this={chatWrapEl}>
  {#each chatEntries as item (item.entry.id)}
    {#if item.type === 'message'}
      {#if item.entry.kind === 'amelia'}
        <div class="bubble-row">
          <div class="avatar-bubble amelia-av" aria-hidden="true">A</div>
          <div class="bubble amelia">
            {#if item.entry.pillarTag}
              <div class="pilar-tag">{item.entry.pillarTag}</div>
            {/if}
            {@html item.entry.html}
          </div>
        </div>
      {:else}
        <div class="bubble-row user">
          <div class="avatar-bubble user-av" aria-hidden="true">Tú</div>
          <div class="bubble user">{item.entry.html}</div>
        </div>
      {/if}
    {:else if item.type === 'checkpoint'}
      <div class="bubble-row checkpoint-row" role="region" aria-label={item.entry.pillarTag}>
        <div class="avatar-bubble amelia-av" aria-hidden="true">A</div>
        <div class="bubble amelia checkpoint-bubble">
          <div class="pilar-tag">{item.entry.pillarTag}</div>
          {@html item.entry.introHtml}
        </div>
      </div>
    {:else}
      <!-- intake entry — Amelia prompt + inline input widget -->
      <div class="bubble-row" role="region" aria-label="Pregunta de perfil">
        <div class="avatar-bubble amelia-av" aria-hidden="true">A</div>
        <div class="bubble amelia intake-bubble">
          <p class="intake-prompt">{item.entry.promptHtml}</p>
          {#if item.entry.id === activeIntakeEntryId}
            {#if item.entry.field === 'birthDate'}
              <!-- Three selects: day → month → year (Spanish locale order).
                   Selecting day auto-focuses month; selecting year triggers validation and auto-advance. -->
              <div class="intake-date-selects" role="group" aria-label="Fecha de nacimiento">
                <select
                  class="intake-select"
                  aria-label="Día"
                  bind:value={bdDay}
                  onchange={() => { if (bdDay) bdMonthEl?.focus(); }}
                >
                  <option value="">Día</option>
                  {#each Array.from({ length: 31 }, (_, i) => i + 1) as day (day)}
                    <option value={String(day)}>{day}</option>
                  {/each}
                </select>
                <select
                  class="intake-select"
                  aria-label="Mes"
                  bind:value={bdMonth}
                  bind:this={bdMonthEl}
                  onchange={() => { if (bdMonth) bdYearEl?.focus(); }}
                >
                  <option value="">Mes</option>
                  {#each [
                    [1,'Enero'],[2,'Febrero'],[3,'Marzo'],[4,'Abril'],
                    [5,'Mayo'],[6,'Junio'],[7,'Julio'],[8,'Agosto'],
                    [9,'Septiembre'],[10,'Octubre'],[11,'Noviembre'],[12,'Diciembre']
                  ] as [num, name] (num)}
                    <option value={String(num)}>{name}</option>
                  {/each}
                </select>
                <select
                  class="intake-select"
                  aria-label="Año"
                  bind:value={bdYear}
                  bind:this={bdYearEl}
                  onchange={trySubmitBirthdate}
                >
                  <option value="">Año</option>
                  {#each Array.from(
                    { length: new Date().getFullYear() - 14 - (new Date().getFullYear() - 100) + 1 },
                    (_, i) => new Date().getFullYear() - 14 - i
                  ) as year (year)}
                    <option value={String(year)}>{year}</option>
                  {/each}
                </select>
              </div>
              {#if bdError}
                <p class="intake-date-error" role="alert">{bdError}</p>
              {/if}
            {:else if item.entry.field === 'gender'}
              <div class="intake-gender-row">
                <button
                  type="button"
                  class="intake-gender-btn"
                  aria-label="Masculino"
                  onclick={() => advanceIntakeField('gender', 'male')}
                  onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); advanceIntakeField('gender', 'male'); } }}
                  tabindex={0}
                >
                  Masculino
                </button>
                <button
                  type="button"
                  class="intake-gender-btn"
                  aria-label="Femenino"
                  onclick={() => advanceIntakeField('gender', 'female')}
                  onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); advanceIntakeField('gender', 'female'); } }}
                  tabindex={0}
                >
                  Femenino
                </button>
              </div>
            {:else}
              <div class="intake-input-row">
                <input
                  type="number"
                  min="0"
                  max="600"
                  class="intake-number-input"
                  aria-label="Meses de antigüedad"
                  onkeydown={(e) => {
                    if (e.key === 'Enter') {
                      const target = e.currentTarget as HTMLInputElement;
                      const val = parseInt(target.value, 10);
                      if (!isNaN(val) && val >= 0 && val <= 600) advanceIntakeField('tenureMonths', val);
                    }
                  }}
                />
                <button
                  type="button"
                  class="intake-confirm-btn"
                  aria-label="Confirmar antigüedad"
                  onclick={(e) => {
                    const input = (e.currentTarget as HTMLElement).previousElementSibling as HTMLInputElement;
                    const val = parseInt(input?.value ?? '', 10);
                    if (!isNaN(val) && val >= 0 && val <= 600) advanceIntakeField('tenureMonths', val);
                  }}
                >
                  Confirmar
                </button>
              </div>
            {/if}
          {/if}
        </div>
      </div>
    {/if}
  {/each}

  {#if typingVisible}
    <div class="bubble-row" role="status" aria-label="Amelia está escribiendo">
      <div class="avatar-bubble amelia-av" aria-hidden="true">A</div>
      <div class="bubble amelia typing-bubble">
        <span></span>
        <span></span>
        <span></span>
      </div>
    </div>
  {/if}
</div>

<div class="input-dock">
  <div class="input-inner">
    {#if submitting}
      <div class="status-message" role="status" aria-live="polite">
        Enviando evaluación…
      </div>
    {:else if allAnswered}
      <div class="status-message" role="status" aria-live="polite">
        Procesando…
      </div>
    {:else if checkpointActive}
      <button
        type="button"
        class="btn-continue"
        onclick={advanceFromCheckpoint}
        onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); advanceFromCheckpoint(); } }}
        tabindex={0}
        aria-label="Continuar al siguiente pilar"
      >
        Continuar →
      </button>
      <p class="shortcut-hint">Presiona Enter o Espacio para continuar</p>
    {:else if !intakePhaseComplete}
      <!-- Intake phase: scale buttons hidden; input widget is inside the chat bubble above -->
      <div class="status-message" role="status" aria-live="polite">
        Responde en el chat…
      </div>
    {:else}
      <div
        class="scale-row"
        class:waiting={typingVisible}
        role="group"
        aria-label="Selecciona tu respuesta del 1 al 5"
      >
        <span class="scale-label">En desacuerdo</span>
        <div class="scale-btns">
          {#each SCALE_VALUES as scaleValue (scaleValue)}
            <button
              type="button"
              class="scale-btn {!typingVisible && currentQuestion && answers[currentIndex]?.value === scaleValue ? SCALE_SELECTED_CLASS[scaleValue] : ''}"
              onclick={() => recordAnswer(scaleValue)}
              onkeydown={(e) => handleScaleButtonKeydown(e, scaleValue)}
              tabindex={typingVisible ? -1 : 0}
              aria-label="Opción {scaleValue}: {SCALE_LABEL[scaleValue]}"
              disabled={typingVisible}
            >
              {scaleValue}
            </button>
          {/each}
        </div>
        <span class="scale-label">De acuerdo</span>
      </div>
      <p class="shortcut-hint">Presiona 1–5 en tu teclado para responder</p>
    {/if}
  </div>
</div>

<style>
  :global(:root) {
    --blue:   #1a5fa8;
    --blue-d: #134a87;
    --gold:   #f5a623;
    --bg:     #f5f7fa;
    --white:  #ffffff;
    --text:   #1c2a3a;
    --muted:  #6b7a8d;
    --border: #dde3ec;
  }

  :global(*, *::before, *::after) {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }

  :global(body) {
    font-family: 'Inter', sans-serif;
    background: var(--bg);
    color: var(--text);
    min-height: 100vh;
    line-height: 1.6;
  }

  .top-bar {
    background: var(--white);
    border-bottom: 1px solid var(--border);
    padding: 14px 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    position: sticky;
    top: 0;
    z-index: 100;
  }

  .top-bar-logo {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .logo-icon {
    width: 32px;
    height: 32px;
    background: var(--blue);
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .logo-icon svg {
    width: 18px;
    height: 18px;
    fill: white;
  }

  .logo-name {
    font-size: 18px;
    font-weight: 800;
    color: var(--blue);
    letter-spacing: -0.5px;
  }

  .progress-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: 1;
    max-width: 300px;
    margin: 0 auto;
  }

  .progress-bar-outer {
    flex: 1;
    height: 6px;
    background: var(--bg);
    border-radius: 100px;
    overflow: hidden;
  }

  .progress-bar-inner {
    height: 100%;
    background: linear-gradient(90deg, var(--blue), var(--gold));
    border-radius: 100px;
    transition: width 0.4s ease;
  }

  .progress-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--muted);
    white-space: nowrap;
  }

  .chat-wrap {
    max-width: 720px;
    width: 100%;
    margin: 0 auto;
    padding: 32px 24px 160px;
    display: flex;
    flex-direction: column;
    gap: 20px;
    height: calc(100vh - 64px);
    overflow-y: auto;
  }

  .bubble-row {
    display: flex;
    align-items: flex-end;
    gap: 10px;
    animation: fadeUp 0.35s ease both;
  }

  @keyframes fadeUp {
    from { opacity: 0; transform: translateY(14px); }
    to   { opacity: 1; transform: translateY(0); }
  }

  .bubble-row.user {
    flex-direction: row-reverse;
  }

  .avatar-bubble {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 700;
  }

  .avatar-bubble.amelia-av {
    background: linear-gradient(135deg, var(--blue), var(--gold));
    color: white;
    font-size: 16px;
  }

  .avatar-bubble.user-av {
    background: var(--border);
    color: var(--muted);
    font-size: 10px;
  }

  .bubble {
    max-width: 78%;
    padding: 14px 18px;
    border-radius: 18px;
    font-size: 15px;
    line-height: 1.6;
  }

  .bubble.amelia {
    background: var(--white);
    border: 1px solid var(--border);
    border-bottom-left-radius: 4px;
    box-shadow: 0 2px 10px rgba(0,0,0,.06);
    color: var(--text);
  }

  .bubble.user {
    background: var(--blue);
    color: white;
    border-bottom-right-radius: 4px;
    box-shadow: 0 2px 10px rgba(26,95,168,.2);
  }

  .pilar-tag {
    display: inline-block;
    background: rgba(26,95,168,.1);
    color: var(--blue);
    border-radius: 100px;
    padding: 2px 10px;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    margin-bottom: 8px;
  }

  .typing-bubble {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 14px 18px;
  }

  .typing-bubble span {
    width: 7px;
    height: 7px;
    background: var(--muted);
    border-radius: 50%;
    display: inline-block;
    animation: bounce 0.9s infinite ease-in-out;
  }

  .typing-bubble span:nth-child(2) { animation-delay: 0.15s; }
  .typing-bubble span:nth-child(3) { animation-delay: 0.3s; }

  @keyframes bounce {
    0%, 60%, 100% { transform: translateY(0); }
    30%            { transform: translateY(-6px); }
  }

  .input-dock {
    position: fixed;
    bottom: 0;
    left: 0;
    right: 0;
    background: rgba(245,247,250,.92);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border-top: 1px solid var(--border);
    padding: 16px 24px 20px;
    z-index: 50;
  }

  .input-inner {
    max-width: 720px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .scale-row {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }

  .scale-row.waiting {
    opacity: 0.4;
    pointer-events: none;
  }

  .scale-label {
    font-size: 12px;
    color: var(--muted);
    font-weight: 500;
  }

  .scale-btns {
    display: flex;
    gap: 6px;
    flex: 1;
    justify-content: center;
  }

  .scale-btn {
    width: 46px;
    height: 46px;
    border-radius: 12px;
    border: 1.5px solid var(--border);
    background: var(--white);
    font-size: 15px;
    font-weight: 700;
    cursor: pointer;
    transition: all 0.2s;
    color: var(--text);
    font-family: inherit;
  }

  .scale-btn:hover:not(:disabled) {
    border-color: var(--blue);
    color: var(--blue);
  }

  .scale-btn:disabled {
    cursor: default;
  }

  .scale-btn.sel-1 { background: #fdecea; border-color: #e74c3c; color: #e74c3c; }
  .scale-btn.sel-2 { background: #fef0e6; border-color: #e67e22; color: #e67e22; }
  .scale-btn.sel-3 { background: #fef9e7; border-color: #f5a623; color: #b87a0a; }
  .scale-btn.sel-4 { background: #eafaf1; border-color: #27ae60; color: #27ae60; }
  .scale-btn.sel-5 { background: #e8f4fd; border-color: #1a5fa8; color: #1a5fa8; }

  .btn-continue {
    width: 100%;
    background: var(--blue);
    color: white;
    border: none;
    border-radius: 100px;
    padding: 15px 38px;
    font-size: 15px;
    font-weight: 700;
    cursor: pointer;
    transition: background 0.2s, transform 0.15s, box-shadow 0.2s;
    box-shadow: 0 4px 16px rgba(26,95,168,.3);
    letter-spacing: 0.1px;
    font-family: inherit;
  }

  .btn-continue:hover {
    background: var(--blue-d);
    transform: translateY(-1px);
    box-shadow: 0 6px 20px rgba(26,95,168,.4);
  }

  .btn-continue:focus-visible {
    outline: 2px solid var(--gold);
    outline-offset: 2px;
  }

  .shortcut-hint {
    font-size: 11px;
    color: var(--muted);
    text-align: center;
  }

  .status-message {
    text-align: center;
    color: var(--muted);
    font-size: 14px;
    padding: 12px;
  }

  .intake-bubble {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .intake-prompt {
    margin: 0;
  }

  /* Intake input widgets — styled to feel like part of the bot bubble, not standalone forms. */

  .intake-input-row {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }

  /* Shared base for number input and selects: soft inset look matching the bubble interior. */
  .intake-number-input,
  .intake-select {
    padding: 7px 10px;
    border: 1px solid rgba(26, 95, 168, 0.2);
    border-radius: 10px;
    font-size: 14px;
    font-family: inherit;
    color: var(--text);
    background: rgba(245, 247, 250, 0.7);
    outline: none;
    transition: border-color 0.15s, background 0.15s;
  }

  .intake-number-input {
    flex: 1;
    min-width: 0;
    max-width: 120px;
  }

  .intake-number-input:focus,
  .intake-select:focus {
    border-color: var(--blue);
    background: var(--white);
  }

  /* Three-select date row */
  .intake-date-selects {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  .intake-date-selects .intake-select {
    flex: 1;
    min-width: 0;
    cursor: pointer;
  }

  /* Inline error shown when birthdate validation fails (e.g. Feb 30). */
  .intake-date-error {
    font-size: 12px;
    color: #e74c3c;
    margin: 0;
    padding-top: 2px;
  }

  /* Confirm button — only used for tenure; kept subtle to match bubble style */
  .intake-confirm-btn {
    padding: 7px 14px;
    background: var(--blue);
    color: white;
    border: none;
    border-radius: 10px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    font-family: inherit;
    transition: background 0.2s;
    white-space: nowrap;
  }

  .intake-confirm-btn:hover {
    background: var(--blue-d);
  }

  /* Gender buttons — pill style, feel like choices inside the bubble */
  .intake-gender-row {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }

  .intake-gender-btn {
    flex: 1;
    padding: 9px 18px;
    background: rgba(26, 95, 168, 0.06);
    color: var(--blue);
    border: 1px solid rgba(26, 95, 168, 0.25);
    border-radius: 100px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    font-family: inherit;
    transition: background 0.2s, color 0.2s, border-color 0.2s;
  }

  .intake-gender-btn:hover {
    background: var(--blue);
    color: white;
    border-color: var(--blue);
  }

  .intake-gender-btn:focus-visible {
    outline: 2px solid var(--gold);
    outline-offset: 2px;
  }

  @media (max-width: 540px) {
    .scale-btns { gap: 4px; }
    .scale-btn  { width: 40px; height: 40px; font-size: 13px; }
    .chat-wrap  { padding: 20px 16px 160px; }
  }
</style>
