import { useCallback, useEffect, useState } from 'react';
import { petBridge } from '../shared/bridge';
import {
  extractUgcSkinSlug,
  loadPetSkin,
  normalizePetSkin,
  PET_SKIN_STORAGE_KEY,
  PetSkinId,
  savePetSkin,
} from '../shared/petSkin';
import {
  deleteInstalledUgcSkin,
  importSenaSkinFile,
  type InstalledUgcSkinSummary,
  listInstalledUgcSkins,
  loadInstalledUgcSkinsSync,
} from '../shared/skinPackStore';
import type { AppLocale } from '../shared/types';

export function usePetSkin(): {
  skin: PetSkinId;
  ugcSkins: InstalledUgcSkinSummary[];
  chooseSkin: (skin: PetSkinId) => void;
  importSkinPack: (file: File, locale: AppLocale) => Promise<InstalledUgcSkinSummary>;
  removeSkinPack: (slug: string) => Promise<void>;
} {
  const [skin, setSkin] = useState<PetSkinId>(() => loadPetSkin());
  const [ugcSkins, setUgcSkins] = useState<InstalledUgcSkinSummary[]>(() =>
    loadInstalledUgcSkinsSync()
  );

  const refreshUgcList = useCallback(() => {
    void listInstalledUgcSkins().then((list) => {
      setUgcSkins(list);
      const cur = loadPetSkin();
      const slug = extractUgcSkinSlug(cur);
      if (slug && !list.some((item) => item.slug === slug)) {
        setSkin('classic');
        savePetSkin('classic');
      }
    });
  }, []);

  useEffect(() => {
    refreshUgcList();
    const stopBus = petBridge.subscribe((message) => {
      if (message.type === 'PET_SKIN_CHANGED') {
        setSkin(normalizePetSkin(message.skinId));
      } else if (message.type === 'SKIN_PACKS_UPDATED') {
        refreshUgcList();
      }
    });
    const onStorage = (event: StorageEvent) => {
      if (event.key === PET_SKIN_STORAGE_KEY) {
        setSkin(normalizePetSkin(event.newValue));
      } else if (event.key === 'sena_ugc_skins_index_v1') {
        setUgcSkins(loadInstalledUgcSkinsSync());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      stopBus();
      window.removeEventListener('storage', onStorage);
    };
  }, [refreshUgcList]);

  const chooseSkin = useCallback((nextSkin: PetSkinId) => {
    const normalized = normalizePetSkin(nextSkin);
    setSkin(normalized);
    savePetSkin(normalized);
    petBridge.emit({ type: 'PET_SKIN_CHANGED', skinId: normalized });
  }, []);

  const importSkinPack = useCallback(
    async (file: File, locale: AppLocale): Promise<InstalledUgcSkinSummary> => {
      const summary = await importSenaSkinFile(file, locale);
      const list = await listInstalledUgcSkins();
      setUgcSkins(list);
      petBridge.emit({ type: 'SKIN_PACKS_UPDATED' });
      chooseSkin(summary.skinId);
      return summary;
    },
    [chooseSkin]
  );

  const removeSkinPack = useCallback(
    async (slug: string): Promise<void> => {
      const activeSlug = extractUgcSkinSlug(loadPetSkin());
      await deleteInstalledUgcSkin(slug);
      const list = await listInstalledUgcSkins();
      setUgcSkins(list);
      petBridge.emit({ type: 'SKIN_PACKS_UPDATED' });
      if (activeSlug === slug.trim().toLowerCase()) {
        chooseSkin('classic');
      }
    },
    [chooseSkin]
  );

  return { skin, ugcSkins, chooseSkin, importSkinPack, removeSkinPack };
}
