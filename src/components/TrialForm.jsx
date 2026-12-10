import { useRef, useState } from "react";
import { COMPANY } from "../pages/company.js";

// The 14-day trial sign-up: nothing is sent to our server. It opens WhatsApp with the café's details
// typed out, and the owner sends it there with a photo of the menu.

const FIELDS = [
  { name: "name", label: "Your name", autoComplete: "name", maxLength: 60 },
  { name: "cafe", label: "Café name", autoComplete: "organization", maxLength: 60 },
  { name: "phone", label: "Phone / WhatsApp", autoComplete: "tel-national", inputMode: "numeric", type: "tel", maxLength: 16 },
  { name: "city", label: "City", autoComplete: "address-level2", maxLength: 40 },
  { name: "tables", label: "Tables (optional)", inputMode: "numeric", maxLength: 3, optional: true },
];

// A 10-digit Indian mobile, typed with or without +91 / 0 and spaces. Returns the 10 digits or null.
export function indianMobile(value) {
  const digits = String(value || "").replace(/[\s-]/g, "").replace(/^(\+?91|0)(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export function trialErrors(form) {
  const errors = {};
  if (!form.name.trim()) errors.name = "Please enter your name.";
  if (!form.cafe.trim()) errors.cafe = "Please enter your café's name.";
  if (!indianMobile(form.phone)) errors.phone = "Enter a 10-digit mobile number, for example 98765 43210.";
  if (!form.city.trim()) errors.city = "Please enter your city.";
  if (form.tables.trim() && !/^[1-9]\d{0,2}$/.test(form.tables.trim())) errors.tables = "Enter a number of tables, or leave it empty.";
  return errors;
}

export function trialMessage(form) {
  return [
    "Hi CornerQR, I want the 14-day free trial.",
    `Name: ${form.name.trim()}`,
    `Café: ${form.cafe.trim()}`,
    `Phone: ${indianMobile(form.phone)}`,
    `City: ${form.city.trim()}`,
    `Tables: ${form.tables.trim() || "not sure"}`,
    "I'll send a photo of my menu here.",
  ].join("\n");
}

export default function TrialForm() {
  const [form, setForm] = useState({ name: "", cafe: "", phone: "", city: "", tables: "" });
  const [errors, setErrors] = useState({});
  const [sentLink, setSentLink] = useState("");
  const formRef = useRef(null);

  const submit = (event) => {
    event.preventDefault();
    const found = trialErrors(form);
    setErrors(found);
    const first = FIELDS.find((field) => found[field.name]);
    if (first) {
      formRef.current?.elements[first.name]?.focus();
      return;
    }
    const link = `https://wa.me/${COMPANY.whatsapp}?text=${encodeURIComponent(trialMessage(form))}`;
    window.open(link, "_blank", "noopener");
    setSentLink(link);
  };

  return (
    <form ref={formRef} className="cq-form cq-trial" onSubmit={submit} noValidate>
      <div className="cq-formgrid">
        {FIELDS.map(({ name, label, optional, ...input }) => (
          <div key={name} className={`cq-field cq-field-${name}`}>
            <label htmlFor={`trial-${name}`}>{label}</label>
            <input
              id={`trial-${name}`}
              name={name}
              className="cq-input"
              type={input.type || "text"}
              {...input}
              value={form[name]}
              onChange={(event) => setForm({ ...form, [name]: event.target.value })}
              required={!optional}
              aria-invalid={errors[name] ? "true" : undefined}
              aria-describedby={errors[name] ? `trial-${name}-error` : undefined}
            />
            {errors[name] && <p className="cq-fielderr" id={`trial-${name}-error`}>{errors[name]}</p>}
          </div>
        ))}
      </div>
      <button type="submit" className="cq-btn cq-btn-accent">Start my free trial on WhatsApp</button>
      <div role="status">
        {sentLink && (
          <p className="cq-trialdone">
            WhatsApp opened. Send the message and attach a photo of your menu. We'll have your live menu ready within a day.{" "}
            <a href={sentLink} target="_blank" rel="noopener noreferrer">WhatsApp didn't open?</a>
          </p>
        )}
      </div>
    </form>
  );
}
