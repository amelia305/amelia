<script lang="ts">
  import { auth } from '$lib/firebase';
  import { signInWithPopup, GoogleAuthProvider, OAuthProvider } from 'firebase/auth';
  import { page } from '$app/state';

  let { data } = $props();

  let loading = $state(false);
  let errorMsg = $state<string | null>(null);
  let provider = $state<'google' | 'microsoft' | null>(null);

  async function handleSSO(providerName: 'google' | 'microsoft') {
    loading = true;
    errorMsg = null;
    provider = providerName;

    try {
      const p = providerName === 'google' ? new GoogleAuthProvider() : new OAuthProvider('microsoft.com');

      let credential;
      try {
        credential = await signInWithPopup(auth, p);
      } catch (err: unknown) {
        const code = (err as { code?: string }).code ?? '';
        if (code === 'auth/popup-blocked') {
          errorMsg = 'El popup fue bloqueado. Permita ventanas emergentes e intente de nuevo.';
        } else if (code === 'auth/popup-closed-by-user') {
          errorMsg = 'Se canceló el inicio de sesión. Intente de nuevo.';
        } else {
          errorMsg = 'Ocurrió un error al iniciar sesión. Intente de nuevo.';
        }
        return;
      }

      const idToken = await credential.user.getIdToken();
      const inviteToken = page.params.inviteToken;

      const claimRes = await fetch('/api/invite/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken, inviteToken }),
      });

      if (!claimRes.ok) {
        const body = await claimRes.json().catch(() => ({})) as { reason?: string };
        if (body.reason === 'email_mismatch') {
          await auth.signOut();
          errorMsg = `Esta cuenta no corresponde a la dirección invitada (${data.state === 'claimable' ? data.maskedEmail : ''}).`;
        } else {
          errorMsg = 'No se pudo completar la activación. Intente de nuevo.';
        }
        return;
      }

      const freshToken = await credential.user.getIdToken(true);

      const sessionRes = await fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: freshToken }),
      });

      if (!sessionRes.ok) {
        errorMsg = 'No se pudo crear la sesión. Intente de nuevo.';
        return;
      }

      window.location.href = '/dashboard';
    } finally {
      loading = false;
      provider = null;
    }
  }
</script>

<svelte:head>
  <title>Activar cuenta — DSME-Corp</title>
</svelte:head>

<div class="min-h-screen bg-slate-50 flex items-center justify-center p-4">
  <div class="w-full max-w-sm">
    <div class="text-center mb-8">
      <div class="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-[#003366] mb-4">
        <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24"
          fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
          aria-hidden="true">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        </svg>
      </div>
      <h1 class="text-2xl font-bold text-[#003366]">DSME-Corp</h1>
    </div>

    <div class="bg-white rounded-2xl shadow-sm border border-slate-200 p-8">
      {#if data.state === 'expired'}
        <h2 class="text-lg font-semibold text-slate-800 mb-2">Enlace vencido</h2>
        <p class="text-sm text-slate-600">Este enlace de invitación ha vencido. Solicite un nuevo enlace al socio que le invitó.</p>

      {:else if data.state === 'claimed'}
        <h2 class="text-lg font-semibold text-slate-800 mb-2">Invitación ya usada</h2>
        <p class="text-sm text-slate-600">Esta empresa ya tiene un administrador asignado.</p>

      {:else}
        <h2 class="text-lg font-semibold text-slate-800 mb-1">Activar cuenta</h2>
        <p class="text-sm text-slate-500 mb-6">
          Empresa: <span class="font-medium text-slate-700">{data.companyName}</span>
        </p>

        {#if errorMsg}
          <div role="alert" class="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
            {errorMsg}
          </div>
        {/if}

        <div class="space-y-3">
          <button
            type="button"
            disabled={loading}
            onclick={() => handleSSO('google')}
            onkeydown={(e) => e.key === 'Enter' && handleSSO('google')}
            aria-label="Continuar con Google"
            class="w-full flex items-center justify-center gap-3 py-2.5 px-4 rounded-lg border border-slate-300
                   bg-white text-sm font-medium text-slate-700 hover:bg-slate-50
                   focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#003366]
                   disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {#if loading && provider === 'google'}
              <span class="w-4 h-4 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" aria-hidden="true"></span>
            {:else}
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                <path fill="#4285F4" d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615Z"/>
                <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.184l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18Z"/>
                <path fill="#FBBC05" d="M3.964 10.706A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.706V4.962H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.038l3.007-2.332Z"/>
                <path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.962L3.964 7.294C4.672 5.163 6.656 3.58 9 3.58Z"/>
              </svg>
            {/if}
            Continuar con Google
          </button>

          <button
            type="button"
            disabled={loading}
            onclick={() => handleSSO('microsoft')}
            onkeydown={(e) => e.key === 'Enter' && handleSSO('microsoft')}
            aria-label="Continuar con Microsoft"
            class="w-full flex items-center justify-center gap-3 py-2.5 px-4 rounded-lg border border-slate-300
                   bg-white text-sm font-medium text-slate-700 hover:bg-slate-50
                   focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#003366]
                   disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {#if loading && provider === 'microsoft'}
              <span class="w-4 h-4 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" aria-hidden="true"></span>
            {:else}
              <svg width="18" height="18" viewBox="0 0 23 23" aria-hidden="true">
                <path fill="#f35325" d="M1 1h10v10H1z"/>
                <path fill="#81bc06" d="M12 1h10v10H12z"/>
                <path fill="#05a6f0" d="M1 12h10v10H1z"/>
                <path fill="#ffba08" d="M12 12h10v10H12z"/>
              </svg>
            {/if}
            Continuar con Microsoft
          </button>
        </div>
      {/if}
    </div>
  </div>
</div>
