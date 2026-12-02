import "dotenv/config";
import { prisma } from "../database";

async function main(): Promise<void> {
  const argument = process.argv[2];
  if (!argument || !/^[1-9]\d*$/.test(argument) || !Number.isSafeInteger(Number(argument))) {
    throw new Error("Usage: npm run admin:promote -- <registered-user-id>");
  }
  const id = Number(argument);
  const user = await prisma.user.findUnique({ where: { Id: id } });
  if (!user) throw new Error(`No user found with ID ${id}`);
  await prisma.user.update({ where: { Id: id }, data: { role: "Admin" } });
  console.log(`User ${id} has been promoted to Admin`);
}

main()
  .catch((error: unknown) => {
    console.error("Admin promotion failed:", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
