import { useCallback, useEffect, useState } from 'react';
import { petBridge } from '../shared/bridge';
import {
  loadPetSkin,
  normalizePetSkin,
  PET_SKIN_STORAGE_KEY,
  PetSkinId,
  savePetSkin,
} from '../shared/petSkin';

export function usePetSkin(): {
  skin: PetSkinId;
  chooseSkin: (skin: PetSkinId) => void;
} {
  const [skin, setSkin] = useState<PetSkinId>(() => loadPetSkin());

  useEffect(() => {
    const stopBus = petBridge.subscribe((message) => {
      if (message.type === 'PET_SKIN_CHANGED') {
        setSkin(normalizePetSkin(message.skinId));
      }
    });
    const onStorage = (event: StorageEvent) => {
      if (event.key === PET_SKIN_STORAGE_KEY) {
        setSkin(normalizePetSkin(event.newValue));
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      stopBus();
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const chooseSkin = useCallback((nextSkin: PetSkinId) => {
    const normalized = normalizePetSkin(nextSkin);
    setSkin(normalized);
    savePetSkin(normalized);
    petBridge.emit({ type: 'PET_SKIN_CHANGED', skinId: normalized });
  }, []);

  return { skin, chooseSkin };
}
