import { ConvexError } from "convex/values";
import { addDays, inclusiveDateRangeDays } from "../../../../lib/date";

const API_URL =
  "https://europe-west1-production-eu-327a3.cloudfunctions.net/api";
const MAX_DEPARTMENTS = 500;
const MAX_EMPLOYEES = 5_000;
const MAX_ROLES = 1_000;
const MAX_SHIFTS = 5_000;
const MAX_ASSIGNMENTS = 200;

export type WorkfeedSettings = {
  apiKey: string;
  companyId: string;
  enabled: boolean;
};

export type WorkfeedDepartment = {
  id: string;
  name: string;
};

export type WorkfeedEmployee = {
  id: string;
  firstName: string;
  lastName: string;
  imageUrl: string | null;
  active: boolean;
  departmentIds: string[];
  roleIds: string[];
};

export type WorkfeedRole = {
  id: string;
  departmentId: string;
  name: string;
  active: boolean;
};

export type WorkfeedShift = {
  id: string;
  employeeId: string;
  departmentId: string;
  roleId: string | null;
  start: number;
  end: number;
};

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function string(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function stringArray(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_ASSIGNMENTS) return null;
  const values = value.map(string);
  return values.every(Boolean) ? values : null;
}

function invalidRow(
  kind: "medarbejder" | "rolle",
  index: number,
): never {
  throw new ConvexError(
    `Workfeed returnerede en ugyldig ${kind} i række ${index + 1}`,
  );
}

export async function requestWorkfeed(
  path: string,
  settings: Pick<WorkfeedSettings, "apiKey" | "companyId">,
  query?: Record<string, string>,
) {
  const url = new URL(
    `${API_URL}/companies/${encodeURIComponent(settings.companyId)}${path}`,
  );
  for (const [key, value] of Object.entries(query ?? {})) {
    url.searchParams.set(key, value);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        Accept: "application/json",
        Authorization: settings.apiKey,
      },
    });
  } catch {
    throw new ConvexError("Workfeed kunne ikke kontaktes");
  }

  if (response.status === 401 || response.status === 403) {
    throw new ConvexError("Workfeed afviste CompanyID eller API-nøgle");
  }
  if (!response.ok) {
    throw new ConvexError(`Workfeed svarede med status ${response.status}`);
  }

  try {
    return (await response.json()) as unknown;
  } catch {
    throw new ConvexError("Workfeed returnerede et ugyldigt svar");
  }
}

export function parseDepartments(payload: unknown): WorkfeedDepartment[] {
  if (!Array.isArray(payload)) {
    throw new ConvexError("Workfeed returnerede en ugyldig afdelingsliste");
  }
  if (payload.length > MAX_DEPARTMENTS) {
    throw new ConvexError("Workfeed-kontoen har for mange afdelinger");
  }

  return payload.flatMap((value) => {
    const department = object(value);
    const id = string(department?.id);
    const name = string(department?.name);
    if (!id || !name || department?.isDeleted === true) return [];
    return [{ id, name }];
  });
}

export async function requestDepartments(
  settings: Pick<WorkfeedSettings, "apiKey" | "companyId">,
): Promise<WorkfeedDepartment[]> {
  return parseDepartments(await requestWorkfeed("/departments", settings));
}

export function parseEmployees(payload: unknown): WorkfeedEmployee[] {
  if (!Array.isArray(payload)) {
    throw new ConvexError("Workfeed returnerede en ugyldig medarbejderliste");
  }
  if (payload.length > MAX_EMPLOYEES) {
    throw new ConvexError("Workfeed-kontoen har for mange medarbejdere");
  }

  return payload.map((value, index) => {
    const employee = object(value);
    const id = string(employee?.id);
    if (
      !id ||
      typeof employee?.firstname !== "string" ||
      typeof employee?.lastname !== "string"
    ) {
      return invalidRow("medarbejder", index);
    }
    const firstName = string(employee?.firstname);
    const lastName = string(employee?.lastname);
    const imageUrl = string(employee?.imageURL);
    const departmentIds = stringArray(employee?.departmentIDs);
    if (
      departmentIds === null ||
      (employee?.imageURL !== undefined &&
        employee?.imageURL !== null &&
        typeof employee.imageURL !== "string") ||
      (employee?.isDeleted !== undefined &&
        typeof employee.isDeleted !== "boolean")
    ) {
      return invalidRow("medarbejder", index);
    }
    return {
      id,
      firstName,
      lastName,
      imageUrl: imageUrl.startsWith("https://") ? imageUrl : null,
      active: employee?.isDeleted !== true,
      departmentIds,
      roleIds: stringArray(employee?.roleIDs) ?? [],
    };
  });
}

export type WorkfeedPayPeriod = {
  frequency: "weekly" | "biweekly" | "monthly";
  startsAt: number;
  monthDay: number | null;
};

export function parsePayPeriod(payload: unknown): WorkfeedPayPeriod | null {
  const settings = object(payload);
  const period = object(settings?.payPeriodSetting);
  const frequency = period?.frequency;
  const startsAt = Date.parse(string(period?.startDate));
  if (
    (frequency !== "weekly" &&
      frequency !== "biweekly" &&
      frequency !== "monthly") ||
    !Number.isFinite(startsAt)
  ) {
    return null;
  }
  const monthDay = settings?.salaryPeriodStartDate;
  return {
    frequency,
    startsAt,
    monthDay:
      frequency === "monthly" &&
      typeof monthDay === "number" &&
      Number.isInteger(monthDay) &&
      monthDay >= 1 &&
      monthDay <= 31
        ? monthDay
        : null,
  };
}

export function parseRoles(payload: unknown): WorkfeedRole[] {
  if (!Array.isArray(payload)) {
    throw new ConvexError("Workfeed returnerede en ugyldig rolleliste");
  }
  if (payload.length > MAX_ROLES) {
    throw new ConvexError("Workfeed-kontoen har for mange roller");
  }

  return payload.map((value, index) => {
    const role = object(value);
    const id = string(role?.id);
    const departmentId = string(role?.departmentID);
    const name = string(role?.name);
    if (
      !id ||
      !departmentId ||
      !name ||
      (role?.isDeleted !== undefined && typeof role.isDeleted !== "boolean")
    ) {
      return invalidRow("rolle", index);
    }
    return {
      id,
      departmentId,
      name,
      active: role?.isDeleted !== true,
    };
  });
}

export function parseShifts(payload: unknown): WorkfeedShift[] {
  if (!Array.isArray(payload)) {
    throw new ConvexError("Workfeed returnerede en ugyldig vagtliste");
  }
  if (payload.length > MAX_SHIFTS) {
    throw new ConvexError("Der er for mange Workfeed-vagter i perioden");
  }

  // One unusable shift must not block the rest of the schedule.
  const skip = (index: number, reason: string, id?: unknown) => {
    console.warn(
      `Workfeed-vagt i række ${index + 1} (${String(id ?? "uden id")}) blev sprunget over: ${reason}`,
    );
    return [];
  };

  return payload.flatMap((value, index): WorkfeedShift[] => {
    const shift = object(value);
    if (!shift) return skip(index, "ikke et objekt");
    if (shift.released === false) return [];
    const employeeValue = shift.employeeID;
    const roleValue = shift.roleID;
    const id = string(shift.id);
    const employeeId = string(employeeValue);
    const departmentId = string(shift.departmentID);
    const roleId = string(roleValue);
    const start = Date.parse(string(shift.start));
    const end = Date.parse(string(shift.end));
    if (!id) return skip(index, "mangler id");
    if (!employeeId) return [];
    if (!departmentId) return skip(index, "mangler afdeling", id);
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      return skip(index, "ugyldigt start- eller sluttidspunkt", id);
    }
    if (end <= start) return skip(index, "slutter før den starter", id);
    return [
      {
        id,
        employeeId,
        departmentId,
        roleId: roleId || null,
        start,
        end,
      },
    ];
  });
}

/** Pay for released shifts. Unlike `parseShifts` it keeps shifts nobody is assigned to. */
export function parseShiftPay(payload: unknown) {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap((value) => {
    const shift = object(value);
    const start = Date.parse(string(shift?.start));
    if (!shift || shift.released === false || !Number.isFinite(start)) return [];
    const open = !string(shift.employeeID);
    const pay = typeof shift.grossPay === "number" && Number.isFinite(shift.grossPay) ? Math.round(shift.grossPay * 100) : 0;
    return [{ departmentId: string(shift.departmentID), start, open, payMinor: open ? 0 : pay }];
  });
}

export function parseDepartmentStats(
  payload: unknown,
  { from, through }: { from: string; through: string },
) {
  const expectedDays = inclusiveDateRangeDays(from, through);
  if (!Number.isInteger(expectedDays) || expectedDays < 1 || expectedDays > 31) {
    throw new ConvexError("Workfeed-perioden skal være mellem 1 og 31 dage");
  }
  if (!Array.isArray(payload) || payload.length !== expectedDays) {
    throw new ConvexError("Workfeed-løndata dækker ikke alle dage i perioden");
  }
  const seen = new Set<string>();
  const rows = payload.map((value) => {
    const row = object(value);
    const date = row?.date;
    const cost = row?.laborCost;
    if (
      typeof date !== "string" ||
      typeof cost !== "number" ||
      !Number.isFinite(cost)
    ) {
      throw new ConvexError("Workfeed returnerede ugyldige løndata");
    }
    // Treat the documented decimal amounts as major units; the app stores hundredths.
    const laborCostMinor = Math.round(cost * 100);
    if (!Number.isSafeInteger(laborCostMinor) || seen.has(date)) {
      throw new ConvexError("Workfeed returnerede ugyldige eller gentagne løndata");
    }
    seen.add(date);
    return { date, laborCostMinor };
  });
  for (let day = 0; day < expectedDays; day += 1) {
    if (!seen.has(addDays(from, day))) {
      throw new ConvexError("Workfeed-løndata dækker ikke alle dage i perioden");
    }
  }
  return rows.sort((left, right) => left.date.localeCompare(right.date));
}

export function workfeedErrorMessage(error: unknown) {
  return error instanceof Error && error.message
    ? error.message
    : "Workfeed-synkroniseringen mislykkedes";
}
