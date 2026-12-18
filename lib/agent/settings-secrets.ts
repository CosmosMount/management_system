import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { AgentError } from "./contracts";

export class AgentSecretBox {
  private readonly key: Buffer;

  constructor(secret: string) {
    if (secret.length < 32) throw new AgentError("INVALID", "Agent 配置加密密钥至少需要 32 个字符");
    this.key = createHash("sha256").update(secret).digest();
  }

  encrypt(value: string, profileId: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(profileId));
    const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
  }

  decrypt(value: string, profileId: string): string {
    try {
      const [version, iv, tag, ciphertext, extra] = value.split(".");
      if (version !== "v1" || !iv || !tag || !ciphertext || extra) throw new Error();
      const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64url"));
      decipher.setAAD(Buffer.from(profileId));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
    } catch { throw new AgentError("UNAVAILABLE", "模型密钥无法解密，请检查 Agent 配置加密密钥"); }
  }
}
