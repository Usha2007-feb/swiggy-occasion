import 'dotenv/config';
import { PrismaClient, BookingStatus, EventStatus, OrderStatus, PaymentProvider, PaymentAttemptStatus, PaymentStatus, PayoutStatus, PickupWindowStatus, OrganizationRole, VendorRole } from '@prisma/client';

const prisma = new PrismaClient();

// Fixed UUIDs make the seed idempotent across re-runs.
const IDS = {
  org: '10000000-0000-4000-8000-000000000001',
  userOrganiser: '20000000-0000-4000-8000-000000000001',
  userVendorBombay: '20000000-0000-4000-8000-000000000002',
  userVendorDosa: '20000000-0000-4000-8000-000000000003',
  userAttendeeAarav: '20000000-0000-4000-8000-000000000010',
  userAttendeeDiya: '20000000-0000-4000-8000-000000000011',
  userAttendeeKabir: '20000000-0000-4000-8000-000000000012',
  eventFest: '30000000-0000-4000-8000-000000000001',
  eventHack: '30000000-0000-4000-8000-000000000002',
  vendorBombay: '40000000-0000-4000-8000-000000000001',
  vendorDosa: '40000000-0000-4000-8000-000000000002',
  vendorWok: '40000000-0000-4000-8000-000000000003',
  vendorBrew: '40000000-0000-4000-8000-000000000004',
  vendorKeventers: '40000000-0000-4000-8000-000000000005',
  vendorChaat: '40000000-0000-4000-8000-000000000006',
  bookingBombay: '50000000-0000-4000-8000-000000000001',
  bookingDosa: '50000000-0000-4000-8000-000000000002',
  bookingWok: '50000000-0000-4000-8000-000000000003',
  bookingBrew: '50000000-0000-4000-8000-000000000004',
  bookingKeventers: '50000000-0000-4000-8000-000000000005',
  bookingHackBombay: '50000000-0000-4000-8000-000000000006',
} as const;

async function main() {
  if (process.env.NODE_ENV === 'production' &&
      !(process.env.ALLOW_SANDBOX_DEMO_IN_PROD === 'true' && process.env.DEMO_MODE === 'true')) {
    throw new Error('Demo seeding requires an isolated sandbox.');
  }
  console.log('[seed] Seeding deterministic Swiggy Occasion demo dataset (isDemo=true)...');

  // 1. Organization
  await prisma.organization.upsert({
    where: { id: IDS.org },
    update: {},
    create: {
      id: IDS.org,
      name: 'Campus Cultural Council',
      slug: 'campus-cultural-council',
      city: 'Bengaluru',
      isDemo: true,
    },
  });

  // 2. Demo Users (Attendee, Organiser, Vendor)
  const users = [
    { id: IDS.userOrganiser, email: 'rohan.organiser@demo.occasion.local', fullName: 'Rohan Kulkarni' },
    { id: IDS.userVendorBombay, email: 'bombay.vendor@demo.occasion.local', fullName: 'Vikram Desai' },
    { id: IDS.userVendorDosa, email: 'dosa.vendor@demo.occasion.local', fullName: 'Meera Iyer' },
    { id: IDS.userAttendeeAarav, email: 'aarav.mehta@demo.occasion.local', fullName: 'Aarav Mehta' },
    { id: IDS.userAttendeeDiya, email: 'diya.nair@demo.occasion.local', fullName: 'Diya Nair' },
    { id: IDS.userAttendeeKabir, email: 'kabir.rao@demo.occasion.local', fullName: 'Kabir Rao' },
  ];

  for (const u of users) {
    await prisma.user.upsert({
      where: { id: u.id },
      update: {},
      create: { ...u, isDemo: true },
    });
  }

  await prisma.organizationMember.upsert({
    where: { organizationId_userId: { organizationId: IDS.org, userId: IDS.userOrganiser } },
    update: {},
    create: { organizationId: IDS.org, userId: IDS.userOrganiser, role: OrganizationRole.OWNER },
  });

  // 3. Events
  await prisma.event.upsert({
    where: { id: IDS.eventFest },
    update: {},
    create: {
      id: IDS.eventFest,
      organizationId: IDS.org,
      slug: 'fest-2027',
      name: 'College Cultural Fest 2027',
      venueName: 'Main Quad & Lawns',
      pickupZone: 'Main Quad · Gate 2',
      startDate: new Date('2027-02-18'),
      endDate: new Date('2027-02-20'),
      expectedDailyAttendance: 4500,
      slotIntervalMinutes: 15,
      attendeePlatformFeePaise: 1500,
      vendorCommissionBps: 500,
      targetVendorCount: 5,
      requirementsText:
        'Looking for 5 high-throughput stalls: Mumbai street wraps & chai, South Indian pure veg, Indo-Chinese bowls, cold coffee & shakes, and evening desserts. Minimum 300 plates/hr capacity.',
      status: EventStatus.LIVE,
      isDemo: true,
      publishedAt: new Date('2027-02-10T10:00:00Z'),
    },
  });

  await prisma.event.upsert({
    where: { id: IDS.eventHack },
    update: {},
    create: {
      id: IDS.eventHack,
      organizationId: IDS.org,
      slug: 'techsummit-2027',
      name: 'TechSummit Hackathon 2027',
      venueName: 'Innovation Lawn',
      pickupZone: 'Block C Lawn',
      startDate: new Date('2027-03-12'),
      endDate: new Date('2027-03-13'),
      expectedDailyAttendance: 1800,
      slotIntervalMinutes: 20,
      attendeePlatformFeePaise: 1500,
      vendorCommissionBps: 500,
      targetVendorCount: 3,
      requirementsText: 'Evening & midnight snacks stall at Innovation Lawn.',
      status: EventStatus.DRAFT,
      isDemo: true,
    },
  });

  // 4. Vendors (6 matching Stitch screens)
  const vendors = [
    {
      id: IDS.vendorBombay,
      slug: 'bombay-frankie-chai',
      displayName: 'Bombay Frankie & Chai Co.',
      cuisines: ['Street Wraps', 'Masala Chai'],
      description: 'Hot tawa-seared Mumbai frankie wraps and freshly brewed adrak cutting chai.',
      fssaiVerified: true,
      ratingAvg: 4.7,
      ratingCount: 310,
      isPureVeg: false,
      capacityPerHour: 350,
      avgPrepMin: 9,
      avgPriceMinPaise: 9000,
      avgPriceMaxPaise: 18000,
      payoutAccountLabel: 'HDFC ••4812',
    },
    {
      id: IDS.vendorDosa,
      slug: 'dosa-plaza-campus',
      displayName: 'Dosa Plaza Campus',
      cuisines: ['South Indian', 'Pure Veg'],
      description: 'Crisp dosas, idli platters, and filter coffee for festival crowds.',
      fssaiVerified: true,
      ratingAvg: 4.6,
      ratingCount: 245,
      isPureVeg: true,
      capacityPerHour: 300,
      avgPrepMin: 11,
      avgPriceMinPaise: 8000,
      avgPriceMaxPaise: 16000,
      payoutAccountLabel: 'ICICI ••2219',
    },
    {
      id: IDS.vendorWok,
      slug: 'wok-and-roll-express',
      displayName: 'Wok & Roll Express',
      cuisines: ['Indo-Chinese', 'Bowls'],
      description: 'High-heat noodles, fried rice bowls, and momos.',
      fssaiVerified: true,
      ratingAvg: 4.5,
      ratingCount: 198,
      isPureVeg: false,
      capacityPerHour: 280,
      avgPrepMin: 13,
      avgPriceMinPaise: 13000,
      avgPriceMaxPaise: 22000,
      payoutAccountLabel: 'AXIS ••9041',
    },
    {
      id: IDS.vendorBrew,
      slug: 'brew-and-chill-bar',
      displayName: 'Brew & Chill Bar',
      cuisines: ['Cold Coffee', 'Shakes'],
      description: 'Iced coffees, thick shakes, and citrus coolers.',
      fssaiVerified: true,
      ratingAvg: 4.8,
      ratingCount: 412,
      isPureVeg: true,
      capacityPerHour: 400,
      avgPrepMin: 5,
      avgPriceMinPaise: 7000,
      avgPriceMaxPaise: 15000,
      payoutAccountLabel: 'SBI ••6103',
    },
    {
      id: IDS.vendorKeventers,
      slug: 'keventers-campus',
      displayName: 'Keventers Campus Pop-up',
      cuisines: ['Milkshakes', 'Desserts'],
      description: 'Classic bottled milkshakes and ice-cream sundaes.',
      fssaiVerified: true,
      ratingAvg: 4.6,
      ratingCount: 170,
      isPureVeg: true,
      capacityPerHour: 400,
      avgPrepMin: 6,
      avgPriceMinPaise: 12000,
      avgPriceMaxPaise: 19000,
      payoutAccountLabel: 'HDFC ••7730',
    },
    {
      id: IDS.vendorChaat,
      slug: 'chaat-bazaar-express',
      displayName: 'Chaat Bazaar Express',
      cuisines: ['Pani Puri', 'Chaat'],
      description: 'Fresh street chaat counters with hygienic prep.',
      fssaiVerified: true,
      ratingAvg: 4.5,
      ratingCount: 132,
      isPureVeg: true,
      capacityPerHour: 300,
      avgPrepMin: 7,
      avgPriceMinPaise: 6000,
      avgPriceMaxPaise: 12000,
      payoutAccountLabel: 'KOTAK ••3391',
    },
  ];

  for (const v of vendors) {
    await prisma.vendor.upsert({
      where: { id: v.id },
      update: {},
      create: { ...v, isDemo: true },
    });
  }

  await prisma.vendorMember.upsert({
    where: { vendorId_userId: { vendorId: IDS.vendorBombay, userId: IDS.userVendorBombay } },
    update: {},
    create: { vendorId: IDS.vendorBombay, userId: IDS.userVendorBombay, role: VendorRole.OWNER },
  });
  await prisma.vendorMember.upsert({
    where: { vendorId_userId: { vendorId: IDS.vendorDosa, userId: IDS.userVendorDosa } },
    update: {},
    create: { vendorId: IDS.vendorDosa, userId: IDS.userVendorDosa, role: VendorRole.OWNER },
  });

  // 5. Bookings
  const bookings = [
    { id: IDS.bookingBombay, eventId: IDS.eventFest, vendorId: IDS.vendorBombay, status: BookingStatus.CONFIRMED, stallCode: 'B4', collectionPoint: 'Main Quad', confirmedAt: new Date('2027-02-11T10:00:00Z') },
    { id: IDS.bookingDosa, eventId: IDS.eventFest, vendorId: IDS.vendorDosa, status: BookingStatus.CONFIRMED, stallCode: 'A2', collectionPoint: 'Central Lawn', confirmedAt: new Date('2027-02-11T11:00:00Z') },
    { id: IDS.bookingWok, eventId: IDS.eventFest, vendorId: IDS.vendorWok, status: BookingStatus.CONFIRMED, stallCode: 'C1', collectionPoint: 'Amphitheatre', confirmedAt: new Date('2027-02-11T12:00:00Z') },
    { id: IDS.bookingBrew, eventId: IDS.eventFest, vendorId: IDS.vendorBrew, status: BookingStatus.CONFIRMED, stallCode: 'B1', collectionPoint: 'Main Quad', confirmedAt: new Date('2027-02-11T13:00:00Z') },
    { id: IDS.bookingKeventers, eventId: IDS.eventFest, vendorId: IDS.vendorKeventers, status: BookingStatus.ACCEPTED, stallCode: null, collectionPoint: 'Main Quad', respondedAt: new Date('2027-02-12T09:00:00Z') },
    { id: IDS.bookingHackBombay, eventId: IDS.eventHack, vendorId: IDS.vendorBombay, status: BookingStatus.REQUESTED, stallCode: null, collectionPoint: 'Innovation Lawn', requestNote: 'Organiser requested evening & midnight snacks stall at Innovation Lawn.' },
  ];

  for (const b of bookings) {
    await prisma.vendorBooking.upsert({
      where: { id: b.id },
      update: {},
      create: { ...b, requestedByUserId: IDS.userOrganiser, isDemo: true },
    });
  }

  // 6. Bombay Frankie Menu + EventMenuItems
  const menuDefs = [
    { id: '60000000-0000-4000-8000-000000000001', eventItemId: '61000000-0000-4000-8000-000000000001', name: 'Paneer Tikka Frankie', category: 'Frankie Wraps', description: 'Charred paneer cubes, mint chutney, pickled onions in a flaky paratha.', isVeg: true, isBestseller: true, price: 14000, stockRemaining: 40, isAvailable: true, soldCount: 5 },
    { id: '60000000-0000-4000-8000-000000000002', eventItemId: '61000000-0000-4000-8000-000000000002', name: 'Adrak Cutting Chai', category: 'Chai & Coolers', description: 'Freshly crushed ginger & cardamom tea brewed in brass kettles.', isVeg: true, isBestseller: true, price: 3500, stockRemaining: null, isAvailable: true, soldCount: 3 },
    { id: '60000000-0000-4000-8000-000000000003', eventItemId: '61000000-0000-4000-8000-000000000003', name: 'Butter Chicken Schezwan Frankie', category: 'Frankie Wraps', description: 'Shredded tandoori chicken, egg-washed roti, tangy schezwan mayo.', isVeg: false, isBestseller: false, price: 17000, stockRemaining: 25, isAvailable: true, soldCount: 1 },
    { id: '60000000-0000-4000-8000-000000000004', eventItemId: '61000000-0000-4000-8000-000000000004', name: 'Cheese Chilli Corn Frankie', category: 'Frankie Wraps', description: 'Sweet corn, melted cheese, and green chilli masala.', isVeg: true, isBestseller: false, price: 15000, stockRemaining: 0, isAvailable: false, soldCount: 0 },
  ];

  for (const m of menuDefs) {
    await prisma.menuItem.upsert({
      where: { id: m.id },
      update: {},
      create: {
        id: m.id,
        vendorId: IDS.vendorBombay,
        name: m.name,
        category: m.category,
        description: m.description,
        isVeg: m.isVeg,
        isBestseller: m.isBestseller,
        basePricePaise: m.price,
      },
    });
    await prisma.eventMenuItem.upsert({
      where: { id: m.eventItemId },
      update: {},
      create: {
        id: m.eventItemId,
        vendorBookingId: IDS.bookingBombay,
        menuItemId: m.id,
        eventPricePaise: m.price,
        isAvailable: m.isAvailable,
        stockRemaining: m.stockRemaining,
        soldCount: m.soldCount,
      },
    });
  }

  // 7. Pickup Windows for Bombay Frankie (Day 2: 2027-02-19, IST +05:30)
  const windows = [
    { id: '70000000-0000-4000-8000-000000000001', startsAt: '2027-02-19T10:45:00Z', endsAt: '2027-02-19T11:00:00Z', maxCapacity: 20, reservedCount: 1, status: PickupWindowStatus.OPEN }, // 4:15–4:30 PM IST
    { id: '70000000-0000-4000-8000-000000000002', startsAt: '2027-02-19T11:00:00Z', endsAt: '2027-02-19T11:15:00Z', maxCapacity: 20, reservedCount: 1, status: PickupWindowStatus.OPEN }, // 4:30–4:45 PM IST
    { id: '70000000-0000-4000-8000-000000000003', startsAt: '2027-02-19T11:15:00Z', endsAt: '2027-02-19T11:30:00Z', maxCapacity: 20, reservedCount: 1, status: PickupWindowStatus.OPEN }, // 4:45–5:00 PM IST
    { id: '70000000-0000-4000-8000-000000000004', startsAt: '2027-02-19T11:30:00Z', endsAt: '2027-02-19T11:45:00Z', maxCapacity: 20, reservedCount: 0, status: PickupWindowStatus.OPEN }, // 5:00–5:15 PM IST
  ];

  for (const w of windows) {
    await prisma.pickupWindow.upsert({
      where: { id: w.id },
      update: {},
      create: {
        id: w.id,
        eventId: IDS.eventFest,
        vendorBookingId: IDS.bookingBombay,
        serviceDate: new Date('2027-02-19'),
        startsAt: new Date(w.startsAt),
        endsAt: new Date(w.endsAt),
        maxCapacity: w.maxCapacity,
        reservedCount: w.reservedCount,
        status: w.status,
      },
    });
  }

  // 8. Sample Orders matching Stitch screens (with mathematically consistent stored transactions)
  const sampleOrders = [
    {
      id: '80000000-0000-4000-8000-000000002741',
      orderCode: 'OCC-2741',
      attendeeUserId: IDS.userAttendeeAarav,
      customerName: 'Aarav Mehta',
      pickupWindowId: '70000000-0000-4000-8000-000000000002',
      pickupPin: '4829',
      status: OrderStatus.PREPARING,
      items: [
        { eventMenuItemId: '61000000-0000-4000-8000-000000000001', name: 'Paneer Tikka Frankie', isVeg: true, unit: 14000, qty: 2 },
        { eventMenuItemId: '61000000-0000-4000-8000-000000000002', name: 'Adrak Cutting Chai', isVeg: true, unit: 3500, qty: 2 },
      ],
    },
    {
      id: '80000000-0000-4000-8000-000000002742',
      orderCode: 'OCC-2742',
      attendeeUserId: IDS.userAttendeeDiya,
      customerName: 'Diya Nair',
      pickupWindowId: '70000000-0000-4000-8000-000000000003',
      pickupPin: '9104',
      status: OrderStatus.PLACED,
      items: [
        { eventMenuItemId: '61000000-0000-4000-8000-000000000003', name: 'Butter Chicken Schezwan Frankie', isVeg: false, unit: 17000, qty: 1 },
        { eventMenuItemId: '61000000-0000-4000-8000-000000000002', name: 'Adrak Cutting Chai', isVeg: true, unit: 3500, qty: 1 },
      ],
    },
    {
      id: '80000000-0000-4000-8000-000000002739',
      orderCode: 'OCC-2739',
      attendeeUserId: IDS.userAttendeeKabir,
      customerName: 'Kabir Rao',
      pickupWindowId: '70000000-0000-4000-8000-000000000001',
      pickupPin: '3318',
      status: OrderStatus.READY_FOR_PICKUP,
      items: [
        { eventMenuItemId: '61000000-0000-4000-8000-000000000001', name: 'Paneer Tikka Frankie', isVeg: true, unit: 14000, qty: 3 },
      ],
    },
  ];

  let grossPaise = 0;
  for (const o of sampleOrders) {
    const subtotalPaise = o.items.reduce((sum, item) => sum + item.unit * item.qty, 0);
    const attendeeFeePaise = 1500;
    const totalPaise = subtotalPaise + attendeeFeePaise;
    const commissionPaise = Math.round((subtotalPaise * 500) / 10000);
    const netVendorPaise = subtotalPaise - commissionPaise;
    grossPaise += subtotalPaise;

    const existing = await prisma.order.findUnique({ where: { id: o.id } });
    if (!existing) {
      await prisma.order.create({
        data: {
          id: o.id,
          eventId: IDS.eventFest,
          vendorBookingId: IDS.bookingBombay,
          pickupWindowId: o.pickupWindowId,
          attendeeUserId: o.attendeeUserId,
          orderCode: o.orderCode,
          pickupPin: o.pickupPin,
          status: o.status,
          paymentStatus: PaymentStatus.SIMULATED_PAID,
          subtotalPaise,
          attendeeFeePaise,
          totalPaise,
          commissionPaise,
          netVendorPaise,
          customerNameSnapshot: o.customerName,
          stallCodeSnapshot: 'B4',
          isDemo: true,
          items: {
            create: o.items.map((item) => ({
              eventMenuItemId: item.eventMenuItemId,
              itemNameSnapshot: item.name,
              isVegSnapshot: item.isVeg,
              unitPricePaiseSnapshot: item.unit,
              quantity: item.qty,
              lineTotalPaise: item.unit * item.qty,
            })),
          },
          payments: {
            create: {
              provider: PaymentProvider.SIMULATED_UPI,
              providerRef: `SIM-${o.orderCode}`,
              amountPaise: totalPaise,
              status: PaymentAttemptStatus.SUCCEEDED,
              isSimulated: true,
              settledAt: new Date(),
            },
          },
          statusHistory: {
            create: {
              fromStatus: null,
              toStatus: OrderStatus.PLACED,
              actorUserId: o.attendeeUserId,
              actorRole: 'ATTENDEE',
              note: 'Seeded demo order (simulated UPI payment)',
            },
          },
        },
      });
    }
  }

  // Derive settlement summary strictly from stored demo orders (Decision #8).
  const commissionTotal = Math.round((grossPaise * 500) / 10000);
  await prisma.settlementSummary.upsert({
    where: { vendorBookingId: IDS.bookingBombay },
    update: {
      grossSalesPaise: BigInt(grossPaise),
      orderCount: sampleOrders.length,
      commissionPaise: BigInt(commissionTotal),
      netSettlementPaise: BigInt(grossPaise - commissionTotal),
    },
    create: {
      vendorBookingId: IDS.bookingBombay,
      grossSalesPaise: BigInt(grossPaise),
      orderCount: sampleOrders.length,
      commissionBps: 500,
      commissionPaise: BigInt(commissionTotal),
      netSettlementPaise: BigInt(grossPaise - commissionTotal),
      payoutStatus: PayoutStatus.PREVIEW,
      isSimulated: true,
    },
  });

  // 9. Seeded Activity Feed
  const activityCount = await prisma.eventActivity.count({ where: { eventId: IDS.eventFest } });
  if (activityCount === 0) {
    await prisma.eventActivity.createMany({
      data: [
        {
          eventId: IDS.eventFest,
          vendorBookingId: IDS.bookingBombay,
          orderId: '80000000-0000-4000-8000-000000002741',
          type: 'ORDER_PREPARING',
          title: 'Order #OCC-2741 preparing',
          subtitle: 'Bombay Frankie & Chai Co. · Pickup 4:30 PM',
          isDemo: true,
        },
        {
          eventId: IDS.eventFest,
          vendorBookingId: IDS.bookingDosa,
          type: 'BOOKING_CONFIRMED',
          title: 'Dosa Plaza accepted booking',
          subtitle: 'Menu published to public event page',
          isDemo: true,
        },
        {
          eventId: IDS.eventFest,
          vendorBookingId: IDS.bookingKeventers,
          type: 'BOOKING_ACCEPTED',
          title: 'Keventers Campus · Awaiting stall confirmation',
          subtitle: 'Accepted invite — ready for organiser confirmation',
          isDemo: true,
        },
      ],
    });
  }

  console.log('[seed] Done. Seeded demo data only (isDemo=true); analytics derived from stored rows.');
}

main()
  .catch((err) => {
    console.error('[seed] Failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
