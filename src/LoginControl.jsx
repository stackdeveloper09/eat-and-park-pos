import { useEffect, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { collection, onSnapshot } from "firebase/firestore";
import { db, functions } from "./firebase";

const normalizeIndianPhone = (value) => {
  const digits = String(value || "").replace(/\D/g, "");
  const national = digits.startsWith("91") && digits.length === 12
    ? digits.slice(2)
    : digits.startsWith("0") && digits.length === 11
      ? digits.slice(1)
      : digits;
  return /^[6-9]\d{9}$/.test(national) ? `+91${national}` : "";
};

const cardStyle = { background: "#fff", border: "1px solid #E8E0D0", borderRadius: 14, padding: 18, marginBottom: 18 };
const inputStyle = { padding: "10px 12px", border: "1px solid #D6D3D1", borderRadius: 8, fontSize: 14, boxSizing: "border-box" };
const buttonStyle = { border: "none", borderRadius: 8, padding: "9px 13px", color: "#fff", background: "#C2410C", fontWeight: 700, cursor: "pointer" };

export default function LoginControl({ role }) {
  const [members, setMembers] = useState([]);
  const [adminNumbers, setAdminNumbers] = useState([]);
  const [loadingNumbers, setLoadingNumbers] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [adminNumber, setAdminNumber] = useState("");
  const [newMember, setNewMember] = useState({ name: "", email: "", phone: "", role: "staff" });
  const [passwordTarget, setPasswordTarget] = useState(null);
  const [newPassword, setNewPassword] = useState("");
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const normalizedRole = String(role || "").toLowerCase();
  const canManageAdminNumbers = normalizedRole === "owner";

  useEffect(() => onSnapshot(collection(db, "staff"), (snapshot) => {
    setMembers(snapshot.docs
      .map((entry) => ({ id: entry.id, ...entry.data() }))
      .filter((member) => ["staff", "waiter"].includes(String(member.role || "").toLowerCase()))
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))));
  }, (snapshotError) => {
    console.error("Login control staff list failed:", snapshotError);
    setError(`Staff list load nahi hui: ${snapshotError.message}`);
  }), []);

  const loadAdminNumbers = async () => {
    setLoadingNumbers(true);
    try {
      const response = await httpsCallable(functions, "listAdminNumbers")({});
      setAdminNumbers(response.data.numbers || []);
    } catch (loadError) {
      setError(loadError.message || "Admin numbers load nahi hue.");
    } finally {
      setLoadingNumbers(false);
    }
  };

  useEffect(() => {
    if (canManageAdminNumbers) loadAdminNumbers();
  }, [canManageAdminNumbers]);

  const manageAdminNumber = async (payload) => {
    setError("");
    setMessage("");
    setBusy("admin-number");
    try {
      await httpsCallable(functions, "manageAdminNumber")(payload);
      setMessage("Admin number update ho gaya.");
      await loadAdminNumbers();
    } catch (actionError) {
      setError(actionError.message || "Admin number update nahi hua.");
    } finally {
      setBusy("");
    }
  };

  const addAdminNumber = async (event) => {
    event.preventDefault();
    const phone = normalizeIndianPhone(adminNumber);
    if (!phone) {
      setError("Valid 10-digit Indian number enter karein.");
      return;
    }
    await manageAdminNumber({ action: "add", phone, role: "admin" });
    setAdminNumber("");
  };

  const addMember = async (event) => {
    event.preventDefault();
    setError("");
    setMessage("");
    setTemporaryPassword("");
    const phone = normalizeIndianPhone(newMember.phone);
    if (!newMember.name.trim() || !newMember.email.trim() || !phone) {
      setError("Name, valid email aur 10-digit phone required hain.");
      return;
    }
    setBusy("add-member");
    try {
      const response = await httpsCallable(functions, "createStaffAccount")({
        name: newMember.name.trim(),
        email: newMember.email.trim().toLowerCase(),
        phone,
        role: newMember.role,
        monthlySalary: 0,
        active: true,
        shiftId: "",
      });
      setTemporaryPassword(response.data.emailSent ? "" : response.data.temporaryPassword || "");
      setMessage(response.data.emailSent
        ? "Account bana aur temporary password email kar diya."
        : "Account bana; email fail hua. Temporary password neeche sirf ek baar dikh raha hai.");
      setNewMember({ name: "", email: "", phone: "", role: "staff" });
    } catch (actionError) {
      setError(actionError.message || "Account create nahi hua.");
    } finally {
      setBusy("");
    }
  };

  const changePassword = async (event) => {
    event.preventDefault();
    if (!passwordTarget || newPassword.length < 6 || newPassword.length > 128) {
      setError("Password/PIN 6 se 128 characters ka hona chahiye.");
      return;
    }
    setError("");
    setMessage("");
    setBusy(passwordTarget.id);
    try {
      await httpsCallable(functions, "setStaffAccountPassword")({
        uid: passwordTarget.id,
        newPassword,
      });
      setPasswordTarget(null);
      setNewPassword("");
      setMessage(`${passwordTarget.name || passwordTarget.email || "Account"} ka password/PIN update ho gaya.`);
    } catch (actionError) {
      setError(actionError.message || "Password/PIN update nahi hua.");
    } finally {
      setBusy("");
    }
  };

  const toggleMember = async (member) => {
    setError("");
    setMessage("");
    setBusy(member.id);
    try {
      await httpsCallable(functions, "setStaffAccountActive")({
        uid: member.id,
        active: member.active === false,
      });
      setMessage(`${member.name || "Account"} ${member.active === false ? "enabled" : "disabled"} hai.`);
    } catch (actionError) {
      setError(actionError.message || "Account status update nahi hua.");
    } finally {
      setBusy("");
    }
  };

  const deleteMember = async (member) => {
    if (!window.confirm(`${member.name || member.email || member.id} account delete karein?`)) return;
    setError("");
    setMessage("");
    setBusy(member.id);
    try {
      await httpsCallable(functions, "deleteStaffAccount")({ uid: member.id });
      setMessage("Account delete ho gaya.");
    } catch (actionError) {
      setError(actionError.message || "Account delete nahi hua.");
    } finally {
      setBusy("");
    }
  };

  return (
    <div>
      {error && <div role="alert" style={{ ...cardStyle, color: "#B91C1C", borderColor: "#FCA5A5" }}>{error}</div>}
      {message && <div role="status" style={{ ...cardStyle, color: "#166534", borderColor: "#86EFAC" }}>{message}</div>}

      {canManageAdminNumbers && (
        <section style={cardStyle}>
          <h3 style={{ marginTop: 0 }}>Admin Numbers</h3>
          <p style={{ color: "#57534E", fontSize: 13 }}>Sirf active registered numbers ko OTP ke baad admin access milega.</p>
          <form onSubmit={addAdminNumber} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
            <input aria-label="New admin phone number" value={adminNumber} onChange={(event) => setAdminNumber(event.target.value)} placeholder="10-digit phone number" style={{ ...inputStyle, flex: 1, minWidth: 200 }} />
            <button type="submit" disabled={busy !== ""} style={buttonStyle}>Add Admin Number</button>
          </form>
          {loadingNumbers ? <div>Loading admin numbers...</div> : adminNumbers.map((number) => (
            <div key={number.phone} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", borderTop: "1px solid #E7E5E4", padding: "10px 0" }}>
              <strong style={{ flex: 1 }}>{number.phone}</strong>
              <span>{number.role || "admin"}</span>
              <button type="button" disabled={busy !== ""} onClick={() => manageAdminNumber({ action: "setActive", phone: number.phone, active: number.active !== true })} style={{ ...buttonStyle, background: number.active ? "#15803D" : "#78716C" }}>
                {number.active ? "ON" : "OFF"}
              </button>
              <button type="button" disabled={busy !== ""} onClick={() => {
                if (window.confirm(`${number.phone} remove karein?`)) manageAdminNumber({ action: "remove", phone: number.phone });
              }} style={{ ...buttonStyle, background: "#B91C1C" }}>Remove</button>
            </div>
          ))}
        </section>
      )}

      <section style={cardStyle}>
        <h3 style={{ marginTop: 0 }}>Staff & Waiter Accounts</h3>
        <form onSubmit={addMember} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8, marginBottom: 16 }}>
          <input aria-label="Staff name" value={newMember.name} onChange={(event) => setNewMember({ ...newMember, name: event.target.value })} placeholder="Name" style={inputStyle} />
          <input aria-label="Staff email" type="email" value={newMember.email} onChange={(event) => setNewMember({ ...newMember, email: event.target.value })} placeholder="Email" style={inputStyle} />
          <input aria-label="Staff phone" value={newMember.phone} onChange={(event) => setNewMember({ ...newMember, phone: event.target.value })} placeholder="Phone" style={inputStyle} />
          <select aria-label="Staff role" value={newMember.role} onChange={(event) => setNewMember({ ...newMember, role: event.target.value })} style={inputStyle}>
            <option value="staff">Staff</option>
            <option value="waiter">Waiter</option>
          </select>
          <button type="submit" disabled={busy !== ""} style={buttonStyle}>{busy === "add-member" ? "Creating..." : "Add Account"}</button>
        </form>
        {temporaryPassword && <p role="status"><strong>Temporary password (email failed):</strong> {temporaryPassword}</p>}

        {members.map((member) => (
          <div key={member.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", borderTop: "1px solid #E7E5E4", padding: "12px 0" }}>
            <div style={{ minWidth: 180, flex: 1 }}>
              <strong>{member.name || "Staff"}</strong>
              <div style={{ color: "#57534E", fontSize: 12 }}>{member.role} · {member.email || member.id}</div>
            </div>
            <span>{member.active === false ? "Inactive" : "Active"}</span>
            <button type="button" disabled={busy !== ""} onClick={() => toggleMember(member)} style={{ ...buttonStyle, background: member.active === false ? "#15803D" : "#78716C" }}>
              {member.active === false ? "Enable" : "Disable"}
            </button>
            <button type="button" disabled={busy !== ""} onClick={() => { setError(""); setPasswordTarget(member); setNewPassword(""); }} style={buttonStyle}>Change password/PIN</button>
            <button type="button" disabled={busy !== ""} onClick={() => deleteMember(member)} style={{ ...buttonStyle, background: "#B91C1C" }}>Delete</button>
          </div>
        ))}
        {members.length === 0 && <div style={{ color: "#57534E", fontSize: 13 }}>Staff ya waiter account nahi mila.</div>}
      </section>

      {passwordTarget && (
        <div role="presentation" onClick={() => setPasswordTarget(null)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.55)", zIndex: 900, display: "grid", placeItems: "center", padding: 16 }}>
          <form onSubmit={changePassword} onClick={(event) => event.stopPropagation()} style={{ ...cardStyle, width: "min(420px, 100%)", margin: 0 }}>
            <h3 style={{ marginTop: 0 }}>Change password/PIN</h3>
            <p>{passwordTarget.name || passwordTarget.email || passwordTarget.id}</p>
            <input autoFocus type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={6} maxLength={128} placeholder="6+ characters" style={{ ...inputStyle, width: "100%", marginBottom: 12 }} />
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" onClick={() => setPasswordTarget(null)} style={{ ...buttonStyle, background: "#78716C" }}>Cancel</button>
              <button type="submit" disabled={busy !== ""} style={buttonStyle}>Save password/PIN</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
