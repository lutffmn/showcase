<script lang="ts">
	import { untrack } from 'svelte';
	import type { PageProps } from './$types';
	import { PROJECT_TYPES, projectTypeLabel } from '#lib/projects.js';

	let { data, form }: PageProps = $props();

	const project = $derived(data.project);
	let submitting = $state(false);
	let gameUploadProgress = $state(0); // 0–100
	let projectType = $state(untrack(() => form?.project_type ?? project.project_type));

	async function handleSubmit(event: SubmitEvent) {
		const hasGameExport = (() => {
			const input = document.getElementById('game_export') as HTMLInputElement;
			return !!input?.files?.[0];
		})();

		if (hasGameExport) {
			event.preventDefault();
			await submitWithProgress();
		}
	}

	function submitWithProgress(): Promise<void> {
		return new Promise((resolve, reject) => {
			const form = document.getElementById('edit-form') as HTMLFormElement;
			if (!form) return resolve();

			const formData = new FormData(form);
			const xhr = new XMLHttpRequest();
			xhr.open('POST', form.action || location.pathname);

			xhr.upload.onprogress = (e) => {
				if (e.lengthComputable) {
					gameUploadProgress = Math.round((e.loaded / e.total) * 100);
				}
			};

			xhr.onload = () => {
				gameUploadProgress = 0;
				submitting = false;
				// SvelteKit returns a redirected response — follow it.
				const redirectUrl = xhr.getResponseHeader('Location');
				if (redirectUrl) {
					location.href = redirectUrl;
				} else if (xhr.status >= 400) {
					// Render errors via JSON payload.
					try {
						const body = JSON.parse(xhr.responseText);
						if (body.error) {
							// Re-populate the form with validation errors.
							form.querySelector('[name=name]')!.value = body.name ?? '';
							form.querySelector('[name=description]')!.value = body.description ?? '';
							form.querySelector('[name=link]')!.value = body.link ?? '';
							form.querySelector('[name=project_type]')!.value = body.project_type ?? 'construct3';
							projectType = body.project_type ?? 'construct3';
							let errorEl = form.querySelector('.error-display');
							if (!errorEl) {
								errorEl = document.createElement('div');
								errorEl.className = 'alert alert-error error-display';
								form.insertBefore(errorEl, form.querySelector('.two-up'));
							}
							errorEl.textContent = body.error;
						}
					} catch {
						reject(new Error(`Upload failed (${xhr.status})`));
					}
				} else {
					location.reload();
				}
			};

			xhr.onerror = () => {
				gameUploadProgress = 0;
				submitting = false;
				reject(new Error('Network error.'));
			};

			submitting = true;
			xhr.send(formData);
		});
	}

	function confirmDelete(event: SubmitEvent) {
		if (!confirm('Delete this project? This cannot be undone.')) {
			event.preventDefault();
		}
	}
</script>

<svelte:head>
	<title>Edit {project.name} · Showcase</title>
</svelte:head>

<div class="form-page">
	<nav class="breadcrumb">
		<a href={`/projects/${project.id}`}>← {project.name}</a>
	</nav>

	<div class="form-head">
		<div class="title-row">
			<h1>Edit project</h1>
			<span class="badge badge-neutral">{projectTypeLabel(project.project_type)}</span>
		</div>
		<p class="muted">Update the details, or replace the thumbnail and file.</p>
	</div>

	{#if form?.error}
		<div class="alert alert-error">{form.error}</div>
	{/if}

	<form
		id="edit-form"
		class="card card-pad"
		method="POST"
		enctype="multipart/form-data"
		onsubmit={handleSubmit}
	>
		<div class="field">
			<label for="name">Project name</label>
			<input id="name" name="name" type="text" required value={form?.name ?? project.name} />
		</div>

		<div class="field">
			<label for="description">Description</label>
			<textarea id="description" name="description" rows="4">{form?.description ?? project.description ?? ''}</textarea>
		</div>

		<div class="field">
			<label for="project_type">Project type</label>
			<select id="project_type" name="project_type" required bind:value={projectType}>
				{#each PROJECT_TYPES as type}
					<option value={type.value}>{type.label}</option>
				{/each}
			</select>
		</div>

		<div class="field">
			<label for="link">Project link</label>
			<input
				id="link"
				name="link"
				type="url"
				required={projectType !== 'construct3'}
				value={form?.link ?? project.link}
			/>
			<span class="hint">
				{projectType === 'construct3'
					? 'Optional when a game export is hosted below.'
					: 'Where the project is played or hosted.'}
			</span>
		</div>

		{#if projectType === 'construct3'}
			<div class="field">
				<label for="game_export">
					Game export <span class="muted">— .zip, optional</span>
				</label>
				{#if project.game_path}
					<div class="current">
						<span class="badge">Hosted export</span>
						<a
							href={`/projects/${project.id}/play/index.html`}
							target="_blank"
							rel="noopener noreferrer"
						>
							Preview ↗
						</a>
						<label class="checkline">
							<input type="checkbox" name="remove_game_export" />
							Remove
						</label>
					</div>
				{/if}
				<input id="game_export" name="game_export" type="file" accept=".zip,application/zip" />
				<span class="hint">
					{project.game_path
						? 'Upload a new .zip to replace the hosted game.'
						: 'Zip the contents of the Construct 3 HTML5 export (with index.html at the top level) and upload it here.'}
				</span>
				{#if gameUploadProgress > 0 && gameUploadProgress < 100}
					<div class="progress-bar">
						<div class="progress-fill" style="width: {gameUploadProgress}%"></div>
						<span class="progress-label">{gameUploadProgress}%</span>
					</div>
				{/if}
			</div>
		{/if}

		<div class="two-up">
			<div class="field">
				<label for="thumbnail">Replace thumbnail</label>
				{#if project.thumbnail_url}
					<div class="current">
						<img src={project.thumbnail_url} alt="Current thumbnail" />
						<label class="checkline">
							<input type="checkbox" name="remove_thumbnail" />
							Remove
						</label>
					</div>
				{/if}
				<input id="thumbnail" name="thumbnail" type="file" accept="image/*" />
				<span class="hint">Leave empty to keep the current image.</span>
			</div>

			<div class="field">
				<label for="file">Replace project file</label>
				{#if project.file_url}
					<div class="current">
						<a href={project.file_url} target="_blank" rel="noopener noreferrer">Current file ↗</a>
						<label class="checkline">
							<input type="checkbox" name="remove_file" />
							Remove
						</label>
					</div>
				{/if}
				<input id="file" name="file" type="file" />
				<span class="hint">Leave empty to keep the current file.</span>
			</div>
		</div>

		<div class="submit-row">
			<a class="btn btn-ghost" href={`/projects/${project.id}`}>Cancel</a>
			<button class="btn" type="submit" disabled={submitting} aria-busy={submitting}>
				{#if submitting}<span class="spinner" aria-hidden="true"></span>{/if}
				{submitting ? 'Uploading…' : 'Save changes'}
			</button>
		</div>
	</form>

	<div class="card card-pad danger-zone">
		<div>
			<strong>Delete project</strong>
			<p class="muted">This permanently removes the project and its uploaded files.</p>
		</div>
		<form method="POST" action={`/projects/${project.id}/delete`} onsubmit={confirmDelete}>
			<button class="btn btn-danger" type="submit">Delete</button>
		</form>
	</div>
</div>

<style>
	.form-page {
		max-width: 620px;
		margin: 1.75rem auto 0;
	}

	.form-page > .card {
		box-shadow: var(--shadow-md);
	}

	.breadcrumb {
		margin-bottom: 1.25rem;
		font-size: 0.9rem;
	}

	.breadcrumb a {
		color: var(--text-muted);
		transition: color 0.18s ease;
	}

	.breadcrumb a:hover {
		color: var(--text);
		text-decoration: none;
	}

	.form-head {
		margin-bottom: 1.5rem;
	}

	.title-row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}

	.form-head h1 {
		margin: 0;
		font-size: clamp(1.6rem, 3vw, 2rem);
	}

	.form-head p {
		margin: 0.35rem 0 0;
	}

	.two-up {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 1rem;
	}

	@media (max-width: 560px) {
		.two-up {
			grid-template-columns: 1fr;
		}
	}

	.current {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		margin-bottom: 0.5rem;
	}

	.current img {
		width: 96px;
		aspect-ratio: 16 / 9;
		object-fit: cover;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border);
		transition: transform 0.3s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.2s ease;
	}

	.current img:hover {
		transform: scale(1.05);
		border-color: var(--primary-deep);
	}

	.submit-row {
		display: flex;
		justify-content: flex-end;
		gap: 0.6rem;
		margin-top: 0.5rem;
	}

	.danger-zone {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		margin-top: 1.5rem;
		border-color: color-mix(in srgb, var(--danger) 30%, var(--border));
	}

	.danger-zone p {
		margin: 0.25rem 0 0;
		font-size: 0.88rem;
	}

	/* ---------------------------------------------------------------
	   Upload progress bar
	--------------------------------------------------------------- */
	.progress-bar {
		position: relative;
		height: 8px;
		background: var(--border);
		border-radius: var(--radius-sm);
		overflow: hidden;
		margin-top: 0.75rem;
	}

	.progress-fill {
		height: 100%;
		background: var(--primary-deep);
		transition: width 0.25s ease;
	}

	.progress-label {
		position: absolute;
		inset-inline-end: 0.5rem;
		top: -1.25rem;
		font-size: 0.8rem;
		color: var(--text-muted);
	}
</style>
