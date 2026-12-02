const requiredMessage = 'Kolom tidak boleh kosong';

function clearRequiredError(field) {
  if (field.validity?.customError && field.validationMessage === requiredMessage) {
    field.setCustomValidity('');
  }
}

export function setFieldRequired(field, required) {
  // Clear the message while the field still participates in validation.
  if (!required) clearRequiredError(field);
  field.required = required;
}

export function installFormValidation(document) {
  document.addEventListener('invalid', ({ target }) => {
    if (target.validity?.valueMissing && !target.validity.customError) {
      target.setCustomValidity(requiredMessage);
    }
  }, true);

  function clearInputValidation({ target }) {
    if (target.type === 'radio' && target.checked && target.name && target.form) {
      for (const field of target.form.elements) {
        if (field.type === 'radio' && field.name === target.name) clearRequiredError(field);
      }
      return;
    }
    clearRequiredError(target);
  }

  document.addEventListener('input', clearInputValidation, true);
  document.addEventListener('change', clearInputValidation, true);
}
