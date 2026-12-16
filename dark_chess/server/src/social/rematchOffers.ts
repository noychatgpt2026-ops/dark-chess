import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

import {
  withFileLock,
  writeJsonAtomically
} from "../storage/jsonFile";
import type { GameMode } from "./statistics";

export interface RematchOffer {
  id: string;
  gameId: string;
  userId: string;
  opponentUserId: string;
  opponentNickname: string;
  mode: GameMode;
  duration: number;
  status: "pending" | "dismissed";
  createdAt: string;
}

const dataDirectory = join(process.cwd(), "data");
const rematchOffersFile = join(dataDirectory, "rematch-offers.json");

async function loadOffers(): Promise<RematchOffer[]> {
  try {
    const content = await readFile(rematchOffersFile, "utf8");
    const data: unknown = JSON.parse(content);

    if (!Array.isArray(data)) {
      throw new Error("Некорректный файл предложений реванша.");
    }

    return data as RematchOffer[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }

    throw error;
  }
}

async function saveOffers(offers: RematchOffer[]): Promise<void> {
  await writeJsonAtomically(rematchOffersFile, offers);
}

export async function ensureRematchOffer(
  gameId: string,
  userId: string,
  opponentUserId: string,
  opponentNickname: string,
  mode: GameMode,
  duration: number
): Promise<RematchOffer> {
  return withFileLock(rematchOffersFile, async () => {
    const offers = await loadOffers();
    const existing = offers.find(offer => offer.gameId === gameId);

    if (existing) {
      return existing;
    }

    const offer: RematchOffer = {
      id: randomUUID(),
      gameId,
      userId,
      opponentUserId,
      opponentNickname,
      mode,
      duration,
      status: "pending",
      createdAt: new Date().toISOString()
    };

    offers.push(offer);
    await saveOffers(offers);
    return offer;
  });
}

export async function getPendingRematchOffers(
  userId: string
): Promise<RematchOffer[]> {
  return withFileLock(rematchOffersFile, async () => {
    const offers = await loadOffers();

    return offers
      .filter(offer =>
        offer.userId === userId &&
        offer.status === "pending"
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  });
}

export async function dismissRematchOffer(
  offerId: string,
  userId: string
): Promise<boolean> {
  return withFileLock(rematchOffersFile, async () => {
    const offers = await loadOffers();
    const offer = offers.find(item => item.id === offerId);

    if (!offer || offer.userId !== userId || offer.status !== "pending") {
      return false;
    }

    offer.status = "dismissed";
    await saveOffers(offers);
    return true;
  });
}
