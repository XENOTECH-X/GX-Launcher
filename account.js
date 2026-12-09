/* ============================================================
   ACCOUNT.JS — profile menu + Customize popup
   ------------------------------------------------------------
   - clicking the player head opens the little account menu
     (dimmed page behind it)
   - "Customize" swaps it for the bigger centred popup with
     Username + Skin fields and a live skin preview
   - username + skin are stored per browser (localStorage)
   ============================================================ */

const SKIN_KEY = 'customSkin';
const SLIM_KEY = 'customSlim';
const PFP_PLACEHOLDER = 'resources/pfp-placeholder.png?v=3';

/* ---------- username ---------- */

function currentUsername() {
    const raw = (typeof getCookie === 'function') ? getCookie('username') : null;
    const name = (raw || '').trim();
    return name || 'Player';
}

function setProfileNames(name) {
    document.querySelectorAll('.profile-name, #profile-name, #account-name').forEach(el => {
        el.textContent = name;
    });
}

function applyUsername(raw) {
    const name = String(raw || '').trim().slice(0, 24) || 'Player';
    if (typeof setCookie === 'function') setCookie('username', name, 365);
    setProfileNames(name);
    return name;
}

/* ---------- skin ---------- */

function loadSkin() {
    try {
        return localStorage.getItem(SKIN_KEY) || null;
    } catch (e) {
        return null;
    }
}

/* slim (Alex) or classic (Steve) body proportions — preview only */

function isSlimSkin() {
    try {
        return localStorage.getItem(SLIM_KEY) === '1';
    } catch (e) {
        return false;
    }
}

function setSlimSkin(on) {
    try { localStorage.setItem(SLIM_KEY, on ? '1' : '0'); } catch (e) {}
    const box = document.getElementById('slim-toggle');
    if (box) box.checked = !!on;
    applySkin(loadSkin());
    return !!on;
}

function onSlimToggle(checked) {
    setSlimSkin(checked);
    showToast(checked ? 'Model: Slim (Alex)' : 'Model: Classic (Steve)');
}

function avatarImages() {
    return Array.from(document.querySelectorAll('#profile-avatar-img, #account-avatar-img'));
}

/** 8x8 head crop of a skin -> data URL (null if the canvas is unavailable) */
function skinHeadUrl(img) {
    try {
        const k = img.width / 64;
        const canvas = document.createElement('canvas');
        canvas.width = 8;
        canvas.height = 8;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, 8 * k, 8 * k, 8 * k, 8 * k, 0, 0, 8, 8);
        return canvas.toDataURL('image/png');
    } catch (e) {
        return null;
    }
}

function applySkin(dataUrl) {
    const scene = document.getElementById('skin-scene');
    const root = document.getElementById('sp-root');
    const hint = document.getElementById('preview-hint');
    const removeBtn = document.getElementById('remove-skin-btn');

    if (!dataUrl) {
        avatarImages().forEach(im => { im.src = PFP_PLACEHOLDER; });
        if (hint) hint.textContent = 'No skin yet — upload one to see it here.';
        if (removeBtn) removeBtn.hidden = true;
        if (scene && root && typeof SkinPreview !== 'undefined') SkinPreview.render(scene, root, null, { slim: isSlimSkin() });
        return;
    }

    const img = new Image();
    img.onload = () => {
        if (scene && root && typeof SkinPreview !== 'undefined') SkinPreview.render(scene, root, img, { slim: isSlimSkin() });
        const head = skinHeadUrl(img);
        if (head) avatarImages().forEach(im => { im.src = head; });
    };
    img.onerror = () => {
        if (hint) hint.textContent = 'That skin could not be read.';
    };
    img.src = dataUrl;

    if (hint) hint.textContent = 'Drag the model to spin it.';
    if (removeBtn) removeBtn.hidden = false;
}

function readFileAsDataUrl(file) {
    return new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(file);
    });
}

function imageSize(src) {
    return new Promise(resolve => {
        const im = new Image();
        im.onload = () => resolve({ w: im.width, h: im.height });
        im.onerror = () => resolve(null);
        im.src = src;
    });
}

async function onSkinUpload(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;

    if (file.type && !/^image\//.test(file.type)) {
        showToast('Pick an image file (PNG skin).', true);
        return;
    }

    const dataUrl = await readFileAsDataUrl(file);
    if (!dataUrl) { showToast('Could not read that file.', true); return; }

    const size = await imageSize(dataUrl);
    if (!size) { showToast('Could not read that image.', true); return; }
    const ok = (size.w === 64 || size.w === 128) && (size.h === 32 || size.h === 64);
    if (!ok) {
        showToast('Skins must be 64×64, 64×32 or 128×128 PNG files.', true, 5000);
        return;
    }

    try {
        localStorage.setItem(SKIN_KEY, dataUrl);
    } catch (e) {
        showToast('That skin is too large to store in this browser.', true);
        return;
    }

    applySkin(dataUrl);
    showToast('Skin updated.');
}

function removeCustomSkin() {
    try { localStorage.removeItem(SKIN_KEY); } catch (e) {}
    applySkin(null);
    showToast('Skin removed.');
}

/* ---------- account menu ---------- */

function isAccountMenuOpen() {
    const home = document.getElementById('home');
    return !!(home && home.classList.contains('account-open'));
}

function openAccountMenu() {
    const home = document.getElementById('home');
    if (!home) return;
    home.classList.add('account-open');
    const chip = document.getElementById('profile-chip');
    if (chip) chip.setAttribute('aria-expanded', 'true');
    const name = document.getElementById('account-name');
    if (name) name.textContent = currentUsername();
}

function closeAccountMenu() {
    const home = document.getElementById('home');
    if (home) home.classList.remove('account-open');
    const chip = document.getElementById('profile-chip');
    if (chip) chip.setAttribute('aria-expanded', 'false');
}

function toggleAccountMenu(ev) {
    if (ev) ev.stopPropagation();
    if (isAccountMenuOpen()) closeAccountMenu();
    else openAccountMenu();
}

function closeAccountOverlays() {
    closeAccountMenu();
    closeCustomize();
}

/* ---------- customize popup ---------- */

function isCustomizeOpen() {
    const home = document.getElementById('home');
    return !!(home && home.classList.contains('customize-open'));
}

function openCustomize() {
    const home = document.getElementById('home');
    const modal = document.getElementById('customize-modal');
    if (!home || !modal) return;

    closeAccountMenu();
    home.classList.add('customize-open');
    modal.setAttribute('aria-hidden', 'false');

    const input = document.getElementById('customize-username');
    if (input) input.value = currentUsername();

    const previewName = document.getElementById('customize-preview-name');
    if (previewName) previewName.textContent = currentUsername();

    const slimBox = document.getElementById('slim-toggle');
    if (slimBox) slimBox.checked = isSlimSkin();

    applySkin(loadSkin());
    if (input) setTimeout(() => input.focus(), 60);
}

function closeCustomize() {
    const home = document.getElementById('home');
    const modal = document.getElementById('customize-modal');
    if (home) home.classList.remove('customize-open');
    if (modal) modal.setAttribute('aria-hidden', 'true');
}

function saveCustomize() {
    const input = document.getElementById('customize-username');
    const name = applyUsername(input ? input.value : currentUsername());
    const previewName = document.getElementById('customize-preview-name');
    if (previewName) previewName.textContent = name;
    closeCustomize();
    showToast('Profile updated.');
}

/* ---------- wiring ---------- */

document.addEventListener('DOMContentLoaded', () => {
    setProfileNames(currentUsername());
    const slimBox = document.getElementById('slim-toggle');
    if (slimBox) slimBox.checked = isSlimSkin();
    applySkin(loadSkin());

    const input = document.getElementById('customize-username');
    if (input) {
        input.addEventListener('input', () => {
            const previewName = document.getElementById('customize-preview-name');
            if (previewName) previewName.textContent = input.value.trim() || 'Player';
        });
        input.addEventListener('keydown', e => {
            if (e.key === 'Enter') { e.preventDefault(); saveCustomize(); }
        });
    }

    const chip = document.getElementById('profile-chip');
    if (chip) {
        chip.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleAccountMenu();
            }
        });
    }
});

// clicks anywhere outside the chip/menu close the menu
document.addEventListener('click', e => {
    if (!isAccountMenuOpen()) return;
    if (e.target.closest('#profile-wrap') || e.target.closest('#account-scrim')) return;
    closeAccountMenu();
});

// Escape closes the topmost overlay before anything else handles it
document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (isCustomizeOpen()) { closeCustomize(); e.stopPropagation(); return; }
    if (isAccountMenuOpen()) { closeAccountMenu(); e.stopPropagation(); }
}, true);
