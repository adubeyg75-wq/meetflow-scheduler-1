import { google, type calendar_v3 } from "googleapis";
import type { OAuth2Client } from "./token-manager.ts";

const CALENDAR_ID = "primary";

export interface BusyTimeRange {
  readonly start: string;
  readonly end: string;
}

export interface CreateEventParams {
  readonly summary: string;
  readonly description: string;
  readonly startDateTime: string;
  readonly endDateTime: string;
  readonly attendeeEmail: string;
  readonly conferenceRequestId: string;
}

export interface CreateEventResult {
  readonly googleEventId: string;
  readonly meetUrl: string | null;
}

export async function checkFreeBusy(
  oauth2Client: OAuth2Client,
  timeMin: string,
  timeMax: string,
): Promise<BusyTimeRange[]> {
  const calendar = google.calendar({ version: "v3", auth: oauth2Client });

  const params: calendar_v3.Params$Resource$Freebusy$Query = {
    requestBody: {
      timeMin,
      timeMax,
      items: [{ id: CALENDAR_ID }],
    },
  };

  const response = await calendar.freebusy.query(params) as {
    data: calendar_v3.Schema$FreeBusyResponse;
  };

  const calendars = response.data["calendars"];
  const primaryData = calendars?.[CALENDAR_ID];
  const busy = primaryData?.["busy"] ?? [];

  return busy
    .filter(
      (period: calendar_v3.Schema$TimePeriod) =>
        period["start"] != null && period["end"] != null,
    )
    .map((period: calendar_v3.Schema$TimePeriod) => ({
      start: period["start"] ?? "",
      end: period["end"] ?? "",
    }));
}

export async function createEvent(
  oauth2Client: OAuth2Client,
  params: CreateEventParams,
): Promise<CreateEventResult> {
  const calendar = google.calendar({ version: "v3", auth: oauth2Client });

  const insertParams: calendar_v3.Params$Resource$Events$Insert = {
    calendarId: CALENDAR_ID,
    conferenceDataVersion: 1,
    sendUpdates: "none",
    requestBody: {
      summary: params.summary,
      description: params.description || null,
      start: { dateTime: params.startDateTime, timeZone: "UTC" },
      end: { dateTime: params.endDateTime, timeZone: "UTC" },
      attendees: [{ email: params.attendeeEmail }],
      conferenceData: {
        createRequest: {
          requestId: params.conferenceRequestId,
          conferenceSolutionKey: { type: "hangoutsMeet" },
        },
      },
    },
  };

  const response = await calendar.events.insert(insertParams) as {
    data: calendar_v3.Schema$Event;
  };

  const eventId = response.data["id"] ?? "";
  const meetUrl = response.data["hangoutLink"] ?? null;

  return { googleEventId: eventId, meetUrl };
}

export async function cancelEvent(
  oauth2Client: OAuth2Client,
  googleEventId: string,
): Promise<void> {
  const calendar = google.calendar({ version: "v3", auth: oauth2Client });

  await calendar.events.delete({
    calendarId: CALENDAR_ID,
    eventId: googleEventId,
    sendUpdates: "none",
  });
}
