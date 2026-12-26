// Turns responses from the next-generation Realtime Trains API into the shape
// the frontend was built for (the old api.rtt.io format).
const ukTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

// "2026-07-01T09:05:00Z" becomes "1005", the local time in the UK.
const toUkTime = (value) => {
  if (!value) return undefined;
  const local = /T(\d{2}):(\d{2})(?!.*(Z|[+-]\d{2}:?\d{2})$)/.exec(value);
  if (local) return local[1] + local[2];
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? undefined
    : ukTime.format(date).replace(':', '');
};

const ukDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// The date in the UK. Times sent without a zone are already local.
const toUkDate = (value) => {
  if (!value) return undefined;
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(value)) return value.slice(0, 10);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : ukDate.format(date);
};

const getRealtime = (times) =>
  times?.realtimeActual || times?.realtimeForecast || times?.realtimeEstimate;

const POSITIONS = {
  APPROACHING: 'APPR_STAT',
  ARRIVING: 'APPR_PLAT',
  AT_PLATFORM: 'AT_PLAT',
  DEPART_PREPARING: 'DEP_PREP',
  DEPART_READY: 'DEP_READY',
};

// Passengers can use this stop, or could before it was cancelled.
const isPublicStop = ({ scheduledCallType, realtimeCallType, displayAs } = {}) => {
  const type = scheduledCallType || realtimeCallType;
  return type
    ? type.startsWith('ADVERTISED')
    : ['CALL', 'STARTS', 'TERMINATES'].includes(displayAs);
};

const isCancelled = ({ displayAs }) =>
  displayAs === 'CANCELLED' || displayAs === 'DIVERTED';

const toPlaces = (pairs) =>
  (pairs || [])
    .filter((pair) => pair.location?.description)
    .map((pair) => ({ description: pair.location.description }));

const toSchedule = (metadata = {}) => ({
  serviceUid: metadata.identity,
  runDate: metadata.departureDate,
  trainIdentity: metadata.trainReportingIdentity,
  atocName: metadata.operator?.name,
});

const toStop = (temporal, metadata) => {
  const { arrival, departure } = temporal;
  const cancelled = isCancelled(temporal);
  const platform = metadata?.platform;
  // A train cut short here still arrives, but no longer departs. A train that
  // now starts here departs, but no longer arrives.
  const arrives = cancelled || !arrival?.isCancelled ? arrival : undefined;
  const departs = cancelled || !departure?.isCancelled ? departure : undefined;

  return {
    gbttBookedArrival: toUkTime(arrives?.scheduleAdvertised),
    gbttBookedDeparture: toUkTime(departs?.scheduleAdvertised),
    realtimeArrival: toUkTime(getRealtime(arrives)),
    realtimeDeparture: toUkTime(getRealtime(departs)),
    realtimeArrivalActual: Boolean(arrives?.realtimeActual),
    realtimeDepartureActual: Boolean(departs?.realtimeActual),
    platform: platform?.actual || platform?.forecast || platform?.planned,
    displayAs: cancelled ? 'CANCELLED_CALL' : temporal.displayAs || 'CALL',
    serviceLocation: POSITIONS[temporal.status],
  };
};

// The new API lists every train at a station, including ones that end there,
// have already left or carry no passengers. The board only shows departures.
const isDeparture = ({ temporalData, scheduleMetadata }) => {
  const departure = temporalData?.departure;
  return Boolean(
    departure &&
      (departure.scheduleAdvertised || getRealtime(departure)) &&
      !departure.realtimeActual &&
      scheduleMetadata?.identity &&
      scheduleMetadata.inPassengerService !== false &&
      isPublicStop(temporalData) &&
      temporalData.scheduledCallType !== 'ADVERTISED_SET_DOWN' &&
      (temporalData.displayAs !== 'TERMINATES' || departure.isCancelled)
  );
};

const toBoardEntry = (service) => {
  const { temporalData, locationMetadata, scheduleMetadata } = service;
  const temporal = temporalData.departure.isCancelled
    ? { ...temporalData, displayAs: 'CANCELLED' }
    : temporalData;
  return {
    ...toSchedule(scheduleMetadata),
    locationDetail: {
      ...toStop(temporal, locationMetadata),
      departureDate: toUkDate(
        temporal.departure.scheduleAdvertised || getRealtime(temporal.departure)
      ),
      origin: toPlaces(service.origin),
      destination: toPlaces(service.destination),
    },
  };
};

const toBoard = (data) => ({
  location: {
    name: data?.query?.location?.description,
    crs: data?.query?.location?.shortCodes?.[0],
  },
  // An empty station answers 204 with no body.
  services: (data?.services || []).filter(isDeparture).map(toBoardEntry),
});

const toService = (data) => {
  const service = data?.service;
  if (!service) return null;
  return {
    ...toSchedule(service.scheduleMetadata),
    origin: toPlaces(service.origin),
    destination: toPlaces(service.destination),
    locations: (service.locations || [])
      .filter(({ temporalData }) => isPublicStop(temporalData))
      .map(({ temporalData, locationMetadata, location }) => ({
        crs: location?.shortCodes?.[0],
        description: location?.description,
        ...toStop(temporalData, locationMetadata),
      })),
  };
};

module.exports = { toBoard, toService, toUkTime };
