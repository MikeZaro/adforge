/**
 * Schema Validator — Lightweight JSON Schema validation (no external deps).
 * Validates required fields, types, and enum constraints on write.
 */

const fs = require('fs');
const path = require('path');

const SCHEMA_DIR = path.join(__dirname, '..', '..', 'knowledge', 'schema');
const schemaCache = {};

function loadSchema(schemaName) {
  if (schemaCache[schemaName]) return schemaCache[schemaName];
  const file = path.join(SCHEMA_DIR, `${schemaName}.schema.json`);
  if (!fs.existsSync(file)) return null;
  schemaCache[schemaName] = JSON.parse(fs.readFileSync(file, 'utf8'));
  return schemaCache[schemaName];
}

function checkType(value, expectedType) {
  if (Array.isArray(expectedType)) {
    return expectedType.some(t => checkType(value, t));
  }
  if (expectedType === 'null') return value === null;
  if (expectedType === 'array') return Array.isArray(value);
  if (expectedType === 'integer') return typeof value === 'number' && Number.isInteger(value);
  return typeof value === expectedType;
}

/**
 * Validate an object against a named schema.
 * @param {string} schemaName - One of: niche, pain-point, workflow-pattern, product-pattern, evidence, outcome
 * @param {object} obj - The object to validate
 * @returns {{ valid: boolean, errors: string[] }}
 */
function validate(schemaName, obj) {
  const schema = loadSchema(schemaName);
  if (!schema) return { valid: true, errors: [] }; // no schema = pass

  const errors = [];

  // Check required fields
  if (schema.required) {
    for (const field of schema.required) {
      if (obj[field] === undefined || obj[field] === null) {
        errors.push(`Missing required field: ${field}`);
      }
    }
  }

  // Check property types and constraints
  if (schema.properties) {
    for (const [key, propSchema] of Object.entries(schema.properties)) {
      const value = obj[key];
      if (value === undefined) continue;

      // Type check
      if (propSchema.type && !checkType(value, propSchema.type)) {
        errors.push(`Field "${key}": expected ${JSON.stringify(propSchema.type)}, got ${typeof value}`);
        continue;
      }

      // Enum check
      if (propSchema.enum && !propSchema.enum.includes(value)) {
        errors.push(`Field "${key}": value "${value}" not in allowed values [${propSchema.enum.join(', ')}]`);
      }

      // Pattern check (for ID prefixes)
      if (propSchema.pattern && typeof value === 'string') {
        if (!new RegExp(propSchema.pattern).test(value)) {
          errors.push(`Field "${key}": value "${value}" doesn't match pattern ${propSchema.pattern}`);
        }
      }

      // Min/max for numbers
      if (typeof value === 'number') {
        if (propSchema.minimum !== undefined && value < propSchema.minimum) {
          errors.push(`Field "${key}": ${value} is below minimum ${propSchema.minimum}`);
        }
        if (propSchema.maximum !== undefined && value > propSchema.maximum) {
          errors.push(`Field "${key}": ${value} exceeds maximum ${propSchema.maximum}`);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

module.exports = { validate, loadSchema };
