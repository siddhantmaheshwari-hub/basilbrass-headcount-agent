import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["imapflow", "mailparser", "nodemailer", "exceljs", "@electric-sql/pglite"],
};

export default nextConfig;
