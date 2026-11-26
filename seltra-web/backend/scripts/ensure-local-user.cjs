const { PrismaClient } = require('@prisma/client')
const bcrypt = require('bcryptjs')

async function main() {
  const email = process.env.LOCAL_EMAIL?.trim().toLowerCase()
  const password = process.env.LOCAL_PASSWORD ?? ''
  if (!email || password.length < 8) throw new Error('LOCAL_EMAIL and a password of at least 8 characters are required.')

  const prisma = new PrismaClient()
  const passwordHash = await bcrypt.hash(password, 12)
  const name = email.split('@')[0]
  const user = await prisma.user.upsert({
    where: { email },
    update: { passwordHash, deletedAt: null, name },
    create: { email, name, passwordHash },
  })
  const merchantId = 'SELTRA-LOCAL-0001'
  await prisma.merchantApplication.upsert({
    where: { email },
    update: {
      status: 'approved',
      merchantId,
      userId: user.id,
      fullName: name,
    },
    create: {
      email,
      fullName: name,
      phone: '',
      businessName: 'Local store',
      businessType: 'Other',
      storeName: 'Local store',
      whatYouSell: 'Local development store',
      monthlyRevenue: 'Not set',
      status: 'approved',
      merchantId,
      userId: user.id,
      createdBy: 'local-dev',
    },
  })
  await prisma.tenant.upsert({
    where: { slug: 'local-store' },
    update: { ownerId: user.id, name: 'Local store' },
    create: { ownerId: user.id, name: 'Local store', slug: 'local-store', canonical: {} },
  })
  console.log(JSON.stringify({ userId: user.id, email, merchantId }))
  await prisma.$disconnect()
}

main().catch(async (error) => {
  console.error(error)
  process.exit(1)
})
