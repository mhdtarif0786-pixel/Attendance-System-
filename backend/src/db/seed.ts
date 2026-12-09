import crypto from 'node:crypto';
import {
  AttendanceMethod,
  AttendanceStatus,
  HolidayType,
  LeaveType,
  OrganizationType,
  ScopeType,
  SessionType,
  UserStatus,
} from '@prisma/client';
import { getPrisma, initDatabase } from './prisma.js';
import { hashPassword } from '../security/crypto.js';
import { createOrganizationWithOwner, provisionDefaultLeaveBalances } from '../services/orgBootstrapService.js';

export async function seedDemoDataIfEmpty(): Promise<void> {
  const prisma = getPrisma();
  const orgCount = await prisma.organization.count();
  if (orgCount > 0) return;

  console.log('[Seed] Provisioning sample School and Company tenants...');
  const today = new Date().toISOString().slice(0, 10);

  // 1. Company Tenant: Vertex Cloud Systems
  const vertex = await createOrganizationWithOwner({
    organizationName: 'Vertex Cloud Systems',
    slug: 'vertex',
    type: OrganizationType.COMPANY,
    timezone: 'UTC',
    address: '450 Market Street, Suite 900, San Francisco, CA',
    phone: '+1 (415) 555-0192',
    ownerFirstName: 'Elena',
    ownerLastName: 'Vance',
    ownerEmail: 'owner@vertex.io',
    ownerPassword: 'Password@123',
  });

  await prisma.organizationSettings.update({
    where: { organizationId: vertex.org.id },
    data: {
      allowManualCheckIn: true,
      allowQrCheckIn: true,
      allowGpsCheckIn: true,
      geofenceLat: 37.7897,
      geofenceLng: -122.4014,
      geofenceRadiusMeters: 250,
    },
  });

  const hqBranch = await prisma.branch.create({
    data: {
      organizationId: vertex.org.id,
      name: 'San Francisco HQ',
      code: 'SF-HQ',
      address: '450 Market Street',
      geofenceLat: 37.7897,
      geofenceLng: -122.4014,
      geofenceRadiusMeters: 250,
    },
  });

  const engDept = await prisma.department.create({
    data: {
      organizationId: vertex.org.id,
      branchId: hqBranch.id,
      name: 'Platform Engineering',
      code: 'ENG',
    },
  });

  const prodDept = await prisma.department.create({
    data: {
      organizationId: vertex.org.id,
      branchId: hqBranch.id,
      name: 'Product & Design',
      code: 'PROD',
    },
  });

  const dayShift = await prisma.shift.create({
    data: {
      organizationId: vertex.org.id,
      name: 'Core Day Shift',
      startTime: '09:00',
      endTime: '17:30',
      graceMinutes: 10,
    },
  });

  const commonHash = await hashPassword('Password@123');
  const hrUser = await prisma.user.create({
    data: {
      organizationId: vertex.org.id,
      email: 'hr@vertex.io',
      passwordHash: commonHash,
      firstName: 'Marcus',
      lastName: 'Chen',
      code: 'EMP-002',
      branchId: hqBranch.id,
      departmentId: prodDept.id,
      status: UserStatus.ACTIVE,
      emailVerified: true,
    },
  });
  await prisma.userRole.create({
    data: {
      organizationId: vertex.org.id,
      userId: hrUser.id,
      roleId: vertex.roleMap.get('HR_MANAGER')!,
      scopeType: ScopeType.ORG,
    },
  });
  await provisionDefaultLeaveBalances(vertex.org.id, hrUser.id, OrganizationType.COMPANY, prisma);

  const mgrUser = await prisma.user.create({
    data: {
      organizationId: vertex.org.id,
      email: 'manager@vertex.io',
      passwordHash: commonHash,
      firstName: 'Priya',
      lastName: 'Nair',
      code: 'EMP-003',
      branchId: hqBranch.id,
      departmentId: engDept.id,
      status: UserStatus.ACTIVE,
      emailVerified: true,
    },
  });
  await prisma.userRole.create({
    data: {
      organizationId: vertex.org.id,
      userId: mgrUser.id,
      roleId: vertex.roleMap.get('DEPT_MANAGER')!,
      scopeType: ScopeType.DEPARTMENT,
      scopeId: engDept.id,
    },
  });
  await prisma.department.update({
    where: { id: engDept.id },
    data: { managerId: mgrUser.id },
  });
  await provisionDefaultLeaveBalances(vertex.org.id, mgrUser.id, OrganizationType.COMPANY, prisma);

  const emp1 = await prisma.user.create({
    data: {
      organizationId: vertex.org.id,
      email: 'employee@vertex.io',
      passwordHash: commonHash,
      firstName: 'Daniel',
      lastName: 'Brooks',
      code: 'EMP-101',
      branchId: hqBranch.id,
      departmentId: engDept.id,
      status: UserStatus.ACTIVE,
      emailVerified: true,
    },
  });
  await prisma.userRole.create({
    data: {
      organizationId: vertex.org.id,
      userId: emp1.id,
      roleId: vertex.roleMap.get('EMPLOYEE')!,
      scopeType: ScopeType.ORG,
    },
  });
  await prisma.employeeProfile.create({
    data: {
      organizationId: vertex.org.id,
      userId: emp1.id,
      employeeCode: 'EMP-101',
      jobTitle: 'Senior Backend Engineer',
      teamName: 'Core API',
      managerId: mgrUser.id,
      shiftId: dayShift.id,
    },
  });
  await provisionDefaultLeaveBalances(vertex.org.id, emp1.id, OrganizationType.COMPANY, prisma);

  const emp2 = await prisma.user.create({
    data: {
      organizationId: vertex.org.id,
      email: 'nina@vertex.io',
      passwordHash: commonHash,
      firstName: 'Nina',
      lastName: 'Kowalski',
      code: 'EMP-102',
      branchId: hqBranch.id,
      departmentId: prodDept.id,
      status: UserStatus.ACTIVE,
      emailVerified: true,
    },
  });
  await prisma.userRole.create({
    data: {
      organizationId: vertex.org.id,
      userId: emp2.id,
      roleId: vertex.roleMap.get('EMPLOYEE')!,
      scopeType: ScopeType.ORG,
    },
  });
  await prisma.employeeProfile.create({
    data: {
      organizationId: vertex.org.id,
      userId: emp2.id,
      employeeCode: 'EMP-102',
      jobTitle: 'Product Designer',
      teamName: 'Design Systems',
      shiftId: dayShift.id,
    },
  });
  await provisionDefaultLeaveBalances(vertex.org.id, emp2.id, OrganizationType.COMPANY, prisma);

  await prisma.attendanceSession.create({
    data: {
      organizationId: vertex.org.id,
      title: 'HQ Daily Office Check-In',
      sessionType: SessionType.DAILY,
      date: today,
      branchId: hqBranch.id,
      shiftId: dayShift.id,
      qrSecret: crypto.randomBytes(24).toString('hex'),
      qrEnabled: true,
      gpsEnabled: true,
      geofenceLat: 37.7897,
      geofenceLng: -122.4014,
      geofenceRadiusMeters: 250,
      createdById: vertex.owner.id,
      startsAt: new Date(),
    },
  });

  // Seed 6 days of realistic historical attendance for Vertex
  for (let offset = 1; offset <= 6; offset++) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - offset);
    const dateStr = d.toISOString().slice(0, 10);
    for (const [idx, u] of [vertex.owner, hrUser, mgrUser, emp1, emp2].entries()) {
      const status =
        offset === 2 && idx === 3
          ? AttendanceStatus.LATE
          : offset === 4 && idx === 4
            ? AttendanceStatus.ABSENT
            : AttendanceStatus.PRESENT;
      await prisma.attendanceRecord.create({
        data: {
          organizationId: vertex.org.id,
          userId: u.id,
          sessionKey: `DAILY:${dateStr}`,
          date: dateStr,
          checkInTime: status === AttendanceStatus.ABSENT ? null : new Date(`${dateStr}T09:${status === AttendanceStatus.LATE ? '25' : '02'}:00Z`),
          checkOutTime: status === AttendanceStatus.ABSENT ? null : new Date(`${dateStr}T17:32:00Z`),
          workDurationMinutes: status === AttendanceStatus.ABSENT ? null : status === AttendanceStatus.LATE ? 487 : 510,
          lateMinutes: status === AttendanceStatus.LATE ? 25 : 0,
          status,
          method: AttendanceMethod.QR,
        },
      });
    }
  }

  // Today's check-in for hrUser & emp2 so dashboard shows live data immediately
  await prisma.attendanceRecord.create({
    data: {
      organizationId: vertex.org.id,
      userId: hrUser.id,
      sessionKey: `DAILY:${today}`,
      date: today,
      checkInTime: new Date(`${today}T08:55:00Z`),
      status: AttendanceStatus.PRESENT,
      method: AttendanceMethod.GPS,
    },
  });

  await prisma.leaveRequest.create({
    data: {
      organizationId: vertex.org.id,
      userId: emp1.id,
      leaveType: LeaveType.ANNUAL,
      startDate: today,
      endDate: today,
      totalDays: 1,
      reason: 'Scheduled family appointment',
    },
  });

  await prisma.holiday.create({
    data: {
      organizationId: vertex.org.id,
      name: 'Annual Company Offsite',
      date: `${today.slice(0, 4)}-12-25`,
      type: HolidayType.PUBLIC,
    },
  });

  // 2. School Tenant: Oakridge International Academy
  const oakridge = await createOrganizationWithOwner({
    organizationName: 'Oakridge International Academy',
    slug: 'oakridge',
    type: OrganizationType.SCHOOL,
    timezone: 'UTC',
    address: '1200 Oakridge Campus Blvd, Austin, TX',
    phone: '+1 (512) 555-0144',
    ownerFirstName: 'Dr. Clara',
    ownerLastName: 'Sterling',
    ownerEmail: 'principal@oakridge.edu',
    ownerPassword: 'Password@123',
  });

  const stemDept = await prisma.department.create({
    data: {
      organizationId: oakridge.org.id,
      name: 'STEM & Computing',
      code: 'STEM',
    },
  });

  const teacherUser = await prisma.user.create({
    data: {
      organizationId: oakridge.org.id,
      email: 'teacher@oakridge.edu',
      passwordHash: commonHash,
      firstName: 'Prof. Samuel',
      lastName: 'Reed',
      code: 'TCH-010',
      departmentId: stemDept.id,
      status: UserStatus.ACTIVE,
      emailVerified: true,
    },
  });
  await prisma.userRole.create({
    data: {
      organizationId: oakridge.org.id,
      userId: teacherUser.id,
      roleId: oakridge.roleMap.get('TEACHER')!,
      scopeType: ScopeType.DEPARTMENT,
      scopeId: stemDept.id,
    },
  });
  await prisma.teacherProfile.create({
    data: {
      organizationId: oakridge.org.id,
      userId: teacherUser.id,
      employeeCode: 'TCH-010',
      qualification: 'M.Sc. Computer Science',
      specialization: 'Algorithms & Systems',
    },
  });
  await provisionDefaultLeaveBalances(oakridge.org.id, teacherUser.id, OrganizationType.SCHOOL, prisma);

  const grade10 = await prisma.academicClass.create({
    data: {
      organizationId: oakridge.org.id,
      departmentId: stemDept.id,
      name: 'Grade 10 - Science',
      code: 'G10-SCI',
    },
  });

  const secA = await prisma.section.create({
    data: {
      organizationId: oakridge.org.id,
      classId: grade10.id,
      name: 'Section A',
      capacity: 40,
      classTeacherId: teacherUser.id,
    },
  });

  const mathSubj = await prisma.subject.create({
    data: {
      organizationId: oakridge.org.id,
      departmentId: stemDept.id,
      classId: grade10.id,
      name: 'Applied Mathematics',
      code: 'MATH-101',
      teacherId: teacherUser.id,
    },
  });

  const csSubj = await prisma.subject.create({
    data: {
      organizationId: oakridge.org.id,
      departmentId: stemDept.id,
      classId: grade10.id,
      name: 'Computer Science',
      code: 'CS-102',
      teacherId: teacherUser.id,
    },
  });

  const student1 = await prisma.user.create({
    data: {
      organizationId: oakridge.org.id,
      email: 'student@oakridge.edu',
      passwordHash: commonHash,
      firstName: 'Alex',
      lastName: 'Rivera',
      code: 'STU-1001',
      departmentId: stemDept.id,
      status: UserStatus.ACTIVE,
      emailVerified: true,
    },
  });
  await prisma.userRole.create({
    data: {
      organizationId: oakridge.org.id,
      userId: student1.id,
      roleId: oakridge.roleMap.get('STUDENT')!,
      scopeType: ScopeType.ORG,
    },
  });
  await prisma.studentProfile.create({
    data: {
      organizationId: oakridge.org.id,
      userId: student1.id,
      rollNumber: '10A-01',
      admissionNumber: 'OAK-2026-001',
      batchYear: '2026',
    },
  });
  await prisma.enrollment.createMany({
    data: [
      {
        organizationId: oakridge.org.id,
        studentId: student1.id,
        classId: grade10.id,
        sectionId: secA.id,
        subjectId: mathSubj.id,
      },
      {
        organizationId: oakridge.org.id,
        studentId: student1.id,
        classId: grade10.id,
        sectionId: secA.id,
        subjectId: csSubj.id,
      },
    ],
  });
  await provisionDefaultLeaveBalances(oakridge.org.id, student1.id, OrganizationType.SCHOOL, prisma);

  const classSession = await prisma.attendanceSession.create({
    data: {
      organizationId: oakridge.org.id,
      title: 'CS-102 Morning Lecture',
      sessionType: SessionType.CLASS,
      date: today,
      classId: grade10.id,
      sectionId: secA.id,
      subjectId: csSubj.id,
      qrSecret: crypto.randomBytes(24).toString('hex'),
      qrEnabled: true,
      createdById: teacherUser.id,
      startsAt: new Date(),
    },
  });

  await prisma.attendanceRecord.create({
    data: {
      organizationId: oakridge.org.id,
      userId: student1.id,
      sessionId: classSession.id,
      sessionKey: `SESSION:${classSession.id}`,
      date: today,
      checkInTime: new Date(),
      status: AttendanceStatus.PRESENT,
      method: AttendanceMethod.TEACHER_MARK,
      markedById: teacherUser.id,
    },
  });

  console.log('[Seed] Seed complete.');
}

// Allow running directly via `npm run db:seed`
if (process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js')) {
  initDatabase()
    .then(() => seedDemoDataIfEmpty())
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
