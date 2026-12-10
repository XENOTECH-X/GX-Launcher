/* ============================================================
   POTATO LAUNCHER — VERSION CATALOG
   ------------------------------------------------------------
   Every playable version known to the launcher lives here.
   id    -> folder name inside game/ (also used for the artwork
            file name, see resources/version-art/README.md)
   name  -> short label shown big on the hero panel
   label -> full label (kept for the mods compatibility toast)
   wasm  -> runs on the WASM runtime
   group -> release | beta | legacy
   ORDER MATTERS: newest first inside each group (the home
   screen picks the newest entries for its shelf).
   ============================================================ */

const VERSION_CATALOG = [

  // ---- Release ----
  { id: '26.3-wasm',                 name: '26.3',                label: '26.3 WASM (u0)',              wasm: true , group: 'release' },
  { id: '26.2-wasm',                 name: '26.2',                label: '26.2 WASM (u1)',              wasm: true , group: 'release' },
  { id: '26.1.2-wasm',               name: '26.1.2',              label: '26.1.2 WASM (u1)',            wasm: true , group: 'release' },
  { id: '1.21.11-wasm',              name: '1.21.11',             label: '1.21.11 WASM (u1)',           wasm: true , group: 'release' },
  { id: '1.21.11',                   name: '1.21.11',             label: '1.21.11 (u1)',                wasm: false, group: 'release' },
  { id: '1.20.6-wasm',               name: '1.20.6',              label: '1.20.6 WASM (u0)',            wasm: true , group: 'release' },
  { id: '1.17.1-wasm',               name: '1.17.1',              label: '1.17.1 WASM (u1)',            wasm: true , group: 'release' },
  { id: '1.16.5-wasm',               name: '1.16.5',              label: '1.16.5 WASM (u3)',            wasm: true , group: 'release' },
  { id: '1.16.5',                    name: '1.16.5',              label: '1.16.5 (u3)',                 wasm: false, group: 'release' },
  { id: '1.15.2-wasm',               name: '1.15.2',              label: '1.15.2 WASM (u1)',            wasm: true , group: 'release' },
  { id: '1.15.2',                    name: '1.15.2',              label: '1.15.2 (u1)',                 wasm: false, group: 'release' },
  { id: '1.14.4-wasm',               name: '1.14.4',              label: '1.14.4 WASM (u1)',            wasm: true , group: 'release' },
  { id: '1.14.4',                    name: '1.14.4',              label: '1.14.4 (u1)',                 wasm: false, group: 'release' },
  { id: '1.13.2-wasm',               name: '1.13.2',              label: '1.13.2 WASM (u1)',            wasm: true , group: 'release' },
  { id: '1.13.2',                    name: '1.13.2',              label: '1.13.2 (u1)',                 wasm: false, group: 'release' },
  { id: '1.12.2-wasm',               name: '1.12.2',              label: '1.12.2 WASM (u3)',            wasm: true , group: 'release' },
  { id: '1.12.2',                    name: '1.12.2',              label: '1.12.2 (u3)',                 wasm: false, group: 'release' },
  { id: '1.9.4-wasm',                name: '1.9.4',               label: '1.9.4 WASM (u0)',             wasm: true , group: 'release' },
  { id: '1.9.4',                     name: '1.9.4',               label: '1.9.4 (u0)',                  wasm: false, group: 'release' },
  { id: '1.8.8-wasm',                name: '1.8.8',               label: '1.8.8 WASM (u53)',            wasm: true , group: 'release' },
  { id: '1.8.8',                     name: '1.8.8',               label: '1.8.8 (u53)',                 wasm: false, group: 'release' },
  { id: '1.7.10',                    name: '1.7.10',              label: '1.7.10 (u0)',                 wasm: false, group: 'release' },
  { id: '1.7.10-wasm',               name: '1.7.10',              label: '1.7.10 WASM (u0)',            wasm: true , group: 'release' },
  { id: '1.6.4',                     name: '1.6.4',               label: '1.6.4',                       wasm: false, group: 'release' },
  { id: '1.5.2-wasm',                name: '1.5.2',               label: '1.5.2 WASM (u0)',             wasm: true , group: 'release' },
  { id: '1.5.2',                     name: '1.5.2',               label: '1.5.2 (sp2.01)',              wasm: false, group: 'release' },
  { id: '1.4.7-wasm',                name: '1.4.7',               label: '1.4.7 WASM',                  wasm: true , group: 'release' },
  { id: '1.4.7',                     name: '1.4.7',               label: '1.4.7',                       wasm: false, group: 'release' },
  { id: '1.3.2-wasm',                name: '1.3.2',               label: '1.3.2 WASM',                  wasm: true , group: 'release' },
  { id: '1.2.5-wasm',                name: '1.2.5',               label: '1.2.5 WASM',                  wasm: true , group: 'release' },
  { id: '1.2.5',                     name: '1.2.5',               label: '1.2.5',                       wasm: false, group: 'release' },
  { id: '1.2.3-wasm',                name: '1.2.3',               label: '1.2.3 WASM',                  wasm: true , group: 'release' },
  { id: '1.2.3',                     name: '1.2.3',               label: '1.2.3',                       wasm: false, group: 'release' },
  { id: '1.1',                       name: '1.1',                 label: '1.1',                         wasm: false, group: 'release' },
  { id: '1.0-wasm',                  name: '1.0',                 label: '1.0 WASM',                    wasm: true , group: 'release' },
  { id: '1.0',                       name: '1.0',                 label: '1.0',                         wasm: false, group: 'release' },

  // ---- Beta ----
  { id: 'beta-1.9-wasm',             name: 'Beta 1.9',            label: 'Beta 1.9 WASM',               wasm: true , group: 'beta' },
  { id: 'beta-1.9',                  name: 'Beta 1.9',            label: 'Beta 1.9',                    wasm: false, group: 'beta' },
  { id: 'beta-1.8.1-wasm',           name: 'Beta 1.8.1',          label: 'Beta 1.8.1 WASM',             wasm: true , group: 'beta' },
  { id: 'beta-1.8.1',                name: 'Beta 1.8.1',          label: 'Beta 1.8.1',                  wasm: false, group: 'beta' },
  { id: 'beta-1.7.3',                name: 'Beta 1.7.3',          label: 'Beta 1.7.3',                  wasm: false, group: 'beta' },
  { id: 'beta-1.6.4',                name: 'Beta 1.6.4',          label: 'Beta 1.6.4',                  wasm: false, group: 'beta' },
  { id: 'beta-1.5',                  name: 'Beta 1.5',            label: 'Beta 1.5',                    wasm: false, group: 'beta' },
  { id: 'beta-1.4',                  name: 'Beta 1.4',            label: 'Beta 1.4',                    wasm: false, group: 'beta' },
  { id: 'beta-1.3-wasm',             name: 'Beta 1.3',            label: 'Beta 1.3 WASM',               wasm: true , group: 'beta' },
  { id: 'beta-1.3',                  name: 'Beta 1.3',            label: 'Beta 1.3',                    wasm: false, group: 'beta' },
  { id: 'beta-1.2',                  name: 'Beta 1.2',            label: 'Beta 1.2',                    wasm: false, group: 'beta' },
  { id: 'beta-1.1',                  name: 'Beta 1.1',            label: 'Beta 1.1',                    wasm: false, group: 'beta' },
  { id: 'beta-1.0.2',                name: 'Beta 1.0.2',          label: 'Beta 1.0.2 WASM',             wasm: true , group: 'beta' },
  { id: 'beta-1.0',                  name: 'Beta 1.0',            label: 'Beta 1.0',                    wasm: false, group: 'beta' },

  // ---- Alpha - Pre-Classic ----
  { id: 'alpha-1.2.6-wasm',          name: 'Alpha 1.2.6',         label: 'Alpha 1.2.6 WASM',            wasm: false, group: 'legacy' },
  { id: 'alpha-1.2.6',               name: 'Alpha 1.2.6',         label: 'Alpha 1.2.6',                 wasm: false, group: 'legacy' },
  { id: 'alpha-1.1.2_01',            name: 'Alpha 1.1.2_01',      label: 'Alpha 1.1.2_01',              wasm: false, group: 'legacy' },
  { id: 'alpha-1.0.16_02-wasm',      name: 'Alpha 1.0.16_02',     label: 'Alpha 1.0.16_02 WASM',        wasm: true , group: 'legacy' },
  { id: 'alpha-1.0.6_03',            name: 'Alpha 1.0.6_03',      label: 'Alpha 1.0.6_03',              wasm: false, group: 'legacy' },
  { id: 'alpha-1.0.4',               name: 'Alpha 1.0.4',         label: 'Alpha 1.0.4',                 wasm: false, group: 'legacy' },
  { id: 'alpha-1.0.1_01',            name: 'Alpha 1.0.1_01',      label: 'Alpha 1.0.1_01',              wasm: false, group: 'legacy' },
  { id: 'infdev-wasm',               name: 'Infdev',              label: 'Infdev WASM',                 wasm: true , group: 'legacy' },
  { id: 'indev-20100223-wasm',       name: 'Indev 20100223',      label: 'Indev 20100223',              wasm: true , group: 'legacy' },
  { id: 'indev-20100219-wasm',       name: 'Indev 20100219',      label: 'Indev 20100219',              wasm: true , group: 'legacy' },
  { id: 'indev-20100214-wasm',       name: 'Indev 20100214',      label: 'Indev 20100214',              wasm: true , group: 'legacy' },
  { id: 'indev-20100214',            name: 'Indev 20100214',      label: 'Indev 20100214',              wasm: false, group: 'legacy' },
  { id: 'indev',                     name: 'Indev',               label: 'Indev',                       wasm: false, group: 'legacy' },
  { id: '4k',                        name: '4K',                  label: '4K',                          wasm: false, group: 'legacy' },
  { id: 'classic-0.3.0-wasm',        name: 'Classic 0.3.0',       label: 'Classic 0.3.0 WASM',          wasm: true , group: 'legacy' },
  { id: 'classic-0.0.25a-05-wasm',   name: 'Classic 0.0.25a_05',  label: 'Classic 0.0.25a_05 WASM',     wasm: true , group: 'legacy' },
  { id: 'classic-0.0.24a-03-wasm',   name: 'Classic 0.0.24a_03',  label: 'Classic 0.0.24a_03 WASM',     wasm: true , group: 'legacy' },
  { id: 'classic-0.0.23a-01-wasm',   name: 'Classic 0.0.23a_01',  label: 'Classic 0.0.23a_01 WASM',     wasm: true , group: 'legacy' },
  { id: 'classic-0.0.22a-05-wasm',   name: 'Classic 0.0.22a_05',  label: 'Classic 0.0.22a_05 WASM',     wasm: true , group: 'legacy' },
  { id: 'classic-0.0.21a-wasm',      name: 'Classic 0.0.21a',     label: 'Classic 0.0.21a WASM',        wasm: true , group: 'legacy' },
  { id: 'classic-0.0.20a-02-wasm',   name: 'Classic 0.0.20a_02',  label: 'Classic 0.0.20a_02 WASM',     wasm: true , group: 'legacy' },
  { id: 'classic-0.0.19a-06-wasm',   name: 'Classic 0.0.19a_06',  label: 'Classic 0.0.19a_06 WASM',     wasm: true , group: 'legacy' },
  { id: 'classic-0.0.18a-02-wasm',   name: 'Classic 0.0.18a_02',  label: 'Classic 0.0.18a_02 WASM',     wasm: true , group: 'legacy' },
  { id: 'classic-0.0.17a-wasm',      name: 'Classic 0.0.17a',     label: 'Classic 0.0.17a WASM',        wasm: true , group: 'legacy' },
  { id: 'classic-0.0.16a-02-wasm',   name: 'Classic 0.0.16a_02',  label: 'Classic 0.0.16a_02 WASM',     wasm: true , group: 'legacy' },
  { id: 'classic-0.0.15a-wasm',      name: 'Classic 0.0.15a',     label: 'Classic 0.0.15a WASM',        wasm: true , group: 'legacy' },
  { id: 'classic-0.0.14a-08-wasm',   name: 'Classic 0.0.14a_08',  label: 'Classic 0.0.14a_08 WASM',     wasm: true , group: 'legacy' },
  { id: 'classic-0.0.13a-03-wasm',   name: 'Classic 0.0.13a_03',  label: 'Classic 0.0.13a_03 WASM',     wasm: true , group: 'legacy' },
  { id: 'classic-0.0.12a-03-wasm',   name: 'Classic 0.0.12a_03',  label: 'Classic 0.0.12a_03 WASM',     wasm: true , group: 'legacy' },
  { id: 'classic-0.0.11a-wasm',      name: 'Classic 0.0.11a',     label: 'Classic 0.0.11a WASM',        wasm: true , group: 'legacy' },
  { id: 'pre-classic-rd-161348-wasm', name: 'Pre-Classic RD-161348', label: 'Pre-Classic RD-161348 WASM',  wasm: true , group: 'legacy' },
  { id: 'pre-classic-rd-160052-wasm', name: 'Pre-Classic RD-160052', label: 'Pre-Classic RD-160052 WASM',  wasm: true , group: 'legacy' },
  { id: 'pre-classic-rd-132328-wasm', name: 'Pre-Classic RD-132328', label: 'Pre-Classic RD-132328 WASM',  wasm: true , group: 'legacy' },
  { id: 'pre-classic-rd-132211-wasm', name: 'Pre-Classic RD-132211', label: 'Pre-Classic RD-132211 WASM',  wasm: true , group: 'legacy' },
  { id: 'pre-classic-rd-131655-wasm', name: 'Pre-Classic RD-131655', label: 'Pre-Classic RD-131655 WASM',  wasm: true , group: 'legacy' },
];

/* ============================================================
   CUSTOM CLIENT CATALOG
   ------------------------------------------------------------
   Same shape as VERSION_CATALOG, but these are the community
   clients listed on the old Clients page. They live in the
   "Clients" section of the Versions screen.
   ============================================================ */

const CLIENT_CATALOG = [
  { id: 'Chromium Client',           name: 'Chromium Client',         tag: '26.2-u1',           wasm: true , group: 'clients' },
  { id: 'GX-Client',                 name: 'GX-Client',               tag: '1.8.8-u53',         wasm: true , group: 'clients' },
  { id: 'Aero Client',               name: 'Aero Client',             tag: '1.12.2-u2',         wasm: true , group: 'clients' },
  { id: 'Myven Client',              name: 'Myven Client',            tag: '1.8.8-u53',         wasm: true , group: 'clients' },
  { id: 'Reflex Client',             name: 'Reflex Client',           tag: '1.8.8-u53',         wasm: true , group: 'clients' },
  { id: 'Tuff Client',               name: 'Tuff Client',             tag: '1.12.2-u2',         wasm: true , group: 'clients' },
  { id: 'Tuff Client Beta',          name: 'Tuff Client Beta 1.12.2', tag: '',                  wasm: true , group: 'clients' },
  { id: 'EB Client',                 name: 'EB Client',               tag: '1.8.8-u53',         wasm: true , group: 'clients' },
  { id: 'EB Client 1.8.8',           name: 'EB Client 1.8.8',         tag: '1.8.8-u53',         wasm: true , group: 'clients' },
  { id: 'EB Client 1.14.4',          name: 'EB Client 1.14.4',        tag: '1.14.4-u0',         wasm: true , group: 'clients' },
  { id: 'Precision Client',          name: 'Precision Client',        tag: '1.8.8-u53',         wasm: true , group: 'clients' },
  { id: 'Huzzium Client',            name: 'Huzzium Client',          tag: '1.8.8-u53',         wasm: true , group: 'clients' },
  { id: 'Eclipse Client',            name: 'Eclipse Client',          tag: '1.8.8-u53',         wasm: false, group: 'clients' },
  { id: 'Pixel Client',              name: 'Pixel Client',            tag: '1.12.2-u2',         wasm: true , group: 'clients' },
  { id: 'efi-1.12.2',                name: 'efi-1.12.2',              tag: '1.12.2-u2',         wasm: false, group: 'clients' },
  { id: 'efi-1.8.8',                 name: 'efi-1.8.8',               tag: '1.8.8-u53',         wasm: false, group: 'clients' },
  { id: 'Kozmo Client',              name: 'Kozmo Client',            tag: '1.12.2 u2',         wasm: true , group: 'clients' },
  { id: 'Astra Client',            name: 'Astra Client',            tag: '1.8.8-u53',         wasm: true , group: 'clients' },
  { id: 'Astra Client 2-1.8.8',  name: 'Astra Client 2',          tag: '1.8.8-u53',         wasm: true , group: 'clients' },
  { id: 'Resent Client',             name: 'Resent Client',           tag: '1.8.8-u53',         wasm: true , group: 'clients' },
  { id: 'Eaglet',                    name: 'Eaglet',                  tag: '1.8.8-u53',         wasm: true , group: 'clients' },
  { id: 'Shadow Network',            name: 'Shadow Network',          tag: '1.12.2-u2',         wasm: true , group: 'clients' },
  { id: 'Larp Client 1.14.4',        name: 'Larp Client',             tag: '1.14.4-u0',         wasm: true , group: 'clients' },
  { id: 'Larp Client 1.12.2',        name: 'Larp Client',             tag: '1.12.2-u2',         wasm: true , group: 'clients' },
  { id: 'Eaglerforge',               name: 'Eaglerforge',             tag: '1.8.8-u31',         wasm: false, group: 'clients' },
  { id: 'The Broken Script 1.8.8',   name: 'The Broken Script',       tag: '1.8.8-u53',         wasm: false, group: 'clients' },
  { id: 'Forge Modpack',             name: 'Forge Modpack',           tag: 'mods',              wasm: true , group: 'clients' },
  { id: 'Forge 1.6.4',               name: 'Forge 1.6.4',             tag: '',                  wasm: false, group: 'clients' },
  { id: 'Forge 1.0.0',               name: 'Forge 1.0.0',             tag: '',                  wasm: true , group: 'clients' },
  { id: 'Modern Client',             name: 'Modern Client (1.12.2-u2) WASM', tag: '',                  wasm: true , group: 'clients' },
];
