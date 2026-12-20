import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type { EventSummary, Vendor, Venue } from '../types';

function buildMutableEventFields(ev: EventSummary) {
  return {
    id: ev.id,
    code: ev.code.slice(0, 20),
    name: ev.name.slice(0, 200),
    partner1Name: (ev.partner1Name || '').slice(0, 100),
    partner2Name: (ev.partner2Name || '').slice(0, 100),
    eventType: ev.eventType,
    customEventType: (ev.customEventType || '').slice(0, 120),
    startAt: ev.startAt,
    endAt: ev.endAt || '',
    venueId: ev.venueId || '',
    venueName: (ev.venueName || '').slice(0, 120),
    venueArea: (ev.venueArea || '').slice(0, 80),
    locationText: (ev.locationText || '').slice(0, 300),
    expectedGuests: Number(ev.expectedGuests) || 0,
    plannerId: ev.plannerId || '',
    plannerName: (ev.plannerName || '').slice(0, 120),
    plannerColor: (ev.plannerColor || '').slice(0, 32),
    assignedByName: (ev.assignedByName || '').slice(0, 120),
    salesExecutive: (ev.salesExecutive || '').slice(0, 120),
    coupleUserIds: (ev.coupleAccounts || []).slice(0, 5).map((c) => c.id),
    status: ev.status,
    revision: Number(ev.revision) || 1,
    updatedAt: serverTimestamp(),
  };
}

export async function syncVenueToFirestore(venue: Venue): Promise<void> {
  if (!auth.currentUser) return;
  const path = `venues/${venue.id}`;
  try {
    await setDoc(doc(db, 'venues', venue.id), {
      id: venue.id,
      name: venue.name.slice(0, 120),
      areas: (venue.areas || []).slice(0, 10),
      locationText: (venue.locationText || '').slice(0, 300),
      color: venue.color.slice(0, 32),
      active: Boolean(venue.active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncVendorToFirestore(vendor: Vendor): Promise<void> {
  if (!auth.currentUser) return;
  const path = `vendors/${vendor.id}`;
  try {
    await setDoc(doc(db, 'vendors', vendor.id), {
      id: vendor.id,
      name: vendor.name.slice(0, 150),
      category: vendor.category,
      subcategory: (vendor.subcategory || '').slice(0, 80),
      description: (vendor.description || '').slice(0, 600),
      websiteUrl: (vendor.websiteUrl || '').slice(0, 400),
      instagramHandle: (vendor.instagramHandle || '').slice(0, 120),
      phone: (vendor.phone || '').slice(0, 80),
      email: (vendor.email || '').slice(0, 200),
      imageUrl: (vendor.imageUrl || '').slice(0, 600),
      active: Boolean(vendor.active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncEventToFirestore(ev: EventSummary): Promise<void> {
  if (!auth.currentUser) return;
  const path = `events/${ev.id}`;
  const ref = doc(db, 'events', ev.id);
  try {
    const existingSnap = await getDoc(ref);
    const mutable = buildMutableEventFields(ev);
    if (existingSnap.exists()) {
      // Preserve immutable createdBy and createdAt fields on existing events
      await updateDoc(ref, mutable);
    } else {
      await setDoc(ref, {
        ...mutable,
        createdBy: auth.currentUser.uid,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncCatalogSnapshotToFirestore(
  venues: Venue[],
  vendors: Vendor[],
  events: EventSummary[]
): Promise<{ syncedCount: number }> {
  if (!auth.currentUser) {
    throw new Error('Debés iniciar sesión con Google en Firebase para sincronizar la nube.');
  }
  const uid = auth.currentUser.uid;

  // Read existing event IDs once so repeated syncs update existing docs without overwriting immutable createdAt/createdBy
  const existingEventIds = new Set<string>();
  try {
    const existingSnap = await getDocs(collection(db, 'events'));
    existingSnap.forEach((d) => existingEventIds.add(d.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'events');
  }

  type Op =
    | { kind: 'set'; ref: ReturnType<typeof doc>; data: Record<string, unknown> }
    | { kind: 'update'; ref: ReturnType<typeof doc>; data: Record<string, unknown> };

  const ops: Op[] = [];

  for (const v of venues) {
    ops.push({
      kind: 'set',
      ref: doc(db, 'venues', v.id),
      data: {
        id: v.id,
        name: v.name.slice(0, 120),
        areas: (v.areas || []).slice(0, 10),
        locationText: (v.locationText || '').slice(0, 300),
        color: v.color.slice(0, 32),
        active: Boolean(v.active),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const vendor of vendors) {
    ops.push({
      kind: 'set',
      ref: doc(db, 'vendors', vendor.id),
      data: {
        id: vendor.id,
        name: vendor.name.slice(0, 150),
        category: vendor.category,
        subcategory: (vendor.subcategory || '').slice(0, 80),
        description: (vendor.description || '').slice(0, 600),
        websiteUrl: (vendor.websiteUrl || '').slice(0, 400),
        instagramHandle: (vendor.instagramHandle || '').slice(0, 120),
        phone: (vendor.phone || '').slice(0, 80),
        email: (vendor.email || '').slice(0, 200),
        imageUrl: (vendor.imageUrl || '').slice(0, 600),
        active: Boolean(vendor.active),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const ev of events) {
    const ref = doc(db, 'events', ev.id);
    const mutable = buildMutableEventFields(ev);
    if (existingEventIds.has(ev.id)) {
      ops.push({ kind: 'update', ref, data: mutable });
    } else {
      ops.push({
        kind: 'set',
        ref,
        data: {
          ...mutable,
          createdBy: uid,
          createdAt: serverTimestamp(),
        },
      });
    }
  }

  // Commit in safe chunks of <= 400 operations (Firestore batch limit is 500)
  const BATCH_CHUNK_SIZE = 400;
  try {
    for (let i = 0; i < ops.length; i += BATCH_CHUNK_SIZE) {
      const chunk = ops.slice(i, i + BATCH_CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const op of chunk) {
        if (op.kind === 'update') {
          batch.update(op.ref, op.data);
        } else {
          batch.set(op.ref, op.data);
        }
      }
      await batch.commit();
    }
    return { syncedCount: ops.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'batch_sync');
  }
}

export async function recordPublicRsvpToFirestore(
  eventId: string,
  payload: {
    submissionId: string;
    primaryLastName: string;
    primaryFirstName: string;
    attending: boolean;
    totalPeople: number;
  }
): Promise<void> {
  const path = `events/${eventId}/rsvp_submissions/${payload.submissionId}`;
  try {
    await setDoc(doc(db, 'events', eventId, 'rsvp_submissions', payload.submissionId), {
      id: payload.submissionId,
      eventId,
      primaryLastName: payload.primaryLastName.slice(0, 150),
      primaryFirstName: payload.primaryFirstName.slice(0, 150),
      attending: Boolean(payload.attending),
      totalPeople: Math.min(51, Math.max(1, Number(payload.totalPeople) || 1)),
      submittedAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('Firestore RSVP mirror skipped or failed:', error);
  }
}

export function subscribeFirestoreEventsCount(
  onCount: (count: number) => void
): () => void {
  if (!auth.currentUser) return () => {};
  const path = 'events';
  const q = query(collection(db, path), where('status', 'in', ['en_proceso', 'finalizado']));
  return onSnapshot(
    q,
    (snap) => {
      onCount(snap.size);
    },
    (error) => {
      console.warn('Firestore snapshot warning:', error);
    }
  );
}

export async function fetchFirestoreCollectionCounts(): Promise<{
  venues: number;
  vendors: number;
  events: number;
}> {
  if (!auth.currentUser) return { venues: 0, vendors: 0, events: 0 };
  try {
    const [venuesSnap, vendorsSnap, eventsSnap] = await Promise.all([
      getDocs(collection(db, 'venues')),
      getDocs(collection(db, 'vendors')),
      getDocs(collection(db, 'events')),
    ]);
    return {
      venues: venuesSnap.size,
      vendors: vendorsSnap.size,
      events: eventsSnap.size,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'catalog_counts');
  }
}
