import { scheduleIdentity } from "./scheduleIdentity.js";
import { isValidShiftCode } from "./scheduleSettings.js";

export function isSwappableShiftCode(value) {
  return isValidShiftCode(value);
}

export function getScheduleSwapForCell(requests, employee, date) {
  return requests.find(request => {
    if (
      request.shift_date !== date ||
      (request.status !== "pending" && request.status !== "accepted")
    ) return false;

    return ["requester", "recipient"].some(participant => {
      const participantId = request[`${participant}_id`];
      const employeeId = String(employee.account_id || "");
      if (employeeId) return employeeId === participantId;
      return scheduleIdentity(employee.name) ===
        scheduleIdentity(request[`${participant}_employee_name`]);
    });
  }) || null;
}
