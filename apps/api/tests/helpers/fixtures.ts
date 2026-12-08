// Small builders for test data: one event, its shows, one "T" (test) section per show,
// and seats labelled "T-A1", "T-A2", and so on.
export const testSectionCode = "T";

export function fixtureEvent(id: string, title: string) {
  return { id, title, category: "CRICKET" as const, competition: "Test league", description: "Synthetic test fixture", durationMinutes: 100 };
}

// The sale opened a week before the start, so tests can join the queue straight away.
export function fixtureShow(id: string, eventId: string, startsAt: Date, priceInPaise: number) {
  return { id, eventId, title: "Test match", venueName: "Test stadium", city: "Test city", startsAt,
    saleOpensAt: new Date(startsAt.getTime() - 7 * 86_400_000), priceInPaise, currency: "INR" as const };
}

export function fixtureSection(showId: string, priceInPaise: number) {
  return { showId, code: testSectionCode, name: "Test stand", tier: "Standard", position: "south", priceInPaise, sortOrder: 0 };
}

export function fixtureSeat(showId: string, row: string, number: number) {
  return { showId, sectionCode: testSectionCode, row, number, label: `${testSectionCode}-${row}${number}` };
}
