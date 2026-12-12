const path = require("node:path");
const home = process.env.PAYASYOUASK_HOME || path.join(process.env.HOME, "payasyouask");
const repo = path.resolve(__dirname, "..");
const env = (name) => path.join(home, "env", `${name}.env`);

module.exports = {
  apps: [
    { name: "pay-fnn-service", script: path.join(__dirname, "run-fnn.sh"), args: "service" },
    { name: "pay-fnn-reseller-a", script: path.join(__dirname, "run-fnn.sh"), args: "reseller-a" },
    {
      name: "pay-service",
      cwd: path.join(repo, "apps/service"),
      script: "src/main.ts",
      interpreter: "node",
      node_args: `--env-file=${env("service")}`,
    },
    {
      name: "pay-reseller",
      cwd: path.join(repo, "apps/reseller"),
      script: "src/main.ts",
      interpreter: "node",
      node_args: `--env-file=${env("reseller")}`,
    },
    {
      name: "pay-web",
      cwd: repo,
      script: "deploy/web-server.mjs",
      node_args: `--env-file=${env("web")}`,
    },
  ],
};
